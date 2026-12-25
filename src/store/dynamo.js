// DynamoDB store: one table, three kinds of item (case, value, lock/rate counter).
import crypto from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand, DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { config } from '../config.js';
import { summary } from '../case.js';

const seconds = (ms) => Math.floor(ms / 1000);
const lostRace = (error) => {
  if (error.name !== 'ConditionalCheckFailedException') throw error;
  return false;
};

export class DynamoStore {
  constructor() {
    this.db = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
    this.table = config.table;
  }

  caseItem(c) {
    return {
      pk: `CASE#${c.id}`,
      doc: c,
      tenant: c.tenant, // index "cases": every case of a tenant, summary only
      updatedAt: c.updatedAt,
      s: summary(c),
      ...(c.dueAt ? { due: 'DUE', dueAt: c.dueAt } : {}), // sparse index "due"
      ...(c.expiresAt ? { ttl: seconds(c.expiresAt) } : {}),
    };
  }

  async createCase(c) {
    return this.db
      .send(new PutCommand({ TableName: this.table, Item: this.caseItem(c), ConditionExpression: 'attribute_not_exists(pk)' }))
      .then(() => true, lostRace);
  }

  async getCase(id) {
    const { Item } = await this.db.send(new GetCommand({ TableName: this.table, Key: { pk: `CASE#${id}` }, ConsistentRead: true }));
    return Item?.doc || null;
  }

  async saveCase(c) {
    await this.db.send(new PutCommand({ TableName: this.table, Item: this.caseItem(c) }));
  }

  async listCases(tenant) {
    const rows = [];
    let ExclusiveStartKey;
    do {
      const page = await this.db.send(
        new QueryCommand({
          TableName: this.table,
          IndexName: 'cases',
          KeyConditionExpression: 'tenant = :t',
          ExpressionAttributeValues: { ':t': tenant },
          ScanIndexForward: false,
          ExclusiveStartKey,
        }),
      );
      rows.push(...page.Items.map((item) => item.s));
      ExclusiveStartKey = page.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return rows;
  }

  async dueCases(before, limit = 50) {
    const { Items } = await this.db.send(
      new QueryCommand({
        TableName: this.table,
        IndexName: 'due',
        KeyConditionExpression: 'due = :d AND dueAt <= :b',
        ExpressionAttributeValues: { ':d': 'DUE', ':b': before },
        Limit: limit,
      }),
    );
    return Items.map((item) => item.pk.slice('CASE#'.length));
  }

  async takeRate(key, limit) {
    return this.db
      .send(
        new UpdateCommand({
          TableName: this.table,
          Key: { pk: `RATE#${key}` },
          UpdateExpression: 'ADD used :one SET #ttl = :ttl',
          ConditionExpression: 'attribute_not_exists(used) OR used < :limit',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: { ':one': 1, ':limit': limit, ':ttl': seconds(Date.now()) + 2 * 86400 },
        }),
      )
      .then(() => true, lostRace);
  }

  async getValue(key) {
    const { Item } = await this.db.send(new GetCommand({ TableName: this.table, Key: { pk: `VALUE#${key}` }, ConsistentRead: true }));
    return Item?.value ?? null;
  }

  async putValue(key, value) {
    await this.db.send(new PutCommand({ TableName: this.table, Item: { pk: `VALUE#${key}`, value } }));
  }

  /** A lease, not a queue: if this process dies, the lock frees itself after leaseMs. */
  async withLock(name, fn, { wait = true, leaseMs = 240000 } = {}) {
    const pk = `LOCK#${name}`;
    const owner = crypto.randomUUID();
    const take = () =>
      this.db
        .send(
          new PutCommand({
            TableName: this.table,
            Item: { pk, owner, until: Date.now() + leaseMs, ttl: seconds(Date.now() + leaseMs) + 3600 },
            ConditionExpression: 'attribute_not_exists(pk) OR #until < :now',
            ExpressionAttributeNames: { '#until': 'until' },
            ExpressionAttributeValues: { ':now': Date.now() },
          }),
        )
        .then(() => true, lostRace);

    while (!(await take())) {
      if (!wait) return null;
      await new Promise((resolve) => setTimeout(resolve, 150 + Math.random() * 150));
    }
    try {
      return await fn();
    } finally {
      await this.db
        .send(new DeleteCommand({ TableName: this.table, Key: { pk }, ConditionExpression: '#o = :o', ExpressionAttributeNames: { '#o': 'owner' }, ExpressionAttributeValues: { ':o': owner } }))
        .catch(lostRace);
    }
  }
}
