import { config } from '../config.js';
import { MemoryStore } from './memory.js';

export async function openStore() {
  if (config.store !== 'dynamo') return new MemoryStore();
  const { DynamoStore } = await import('./dynamo.js');
  return new DynamoStore();
}
