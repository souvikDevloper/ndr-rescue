#!/usr/bin/env bash
# Deploys to AWS. Reads TMS_API_KEY, APP_SECRET, WEBHOOK_SECRET and OPS_USERS from .env (never committed).
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1 AWS_REGION="${AWS_REGION:-ap-south-1}"
value() { grep -E "^$1=" .env | head -1 | cut -d= -f2-; }

rm -rf .build && mkdir .build
cp -r src public package.json .build/   # no node_modules: the Lambda runtime ships the AWS SDK

sam deploy --template-file template.yaml --stack-name ndr-rescue --region "$AWS_REGION" \
  --capabilities CAPABILITY_IAM --resolve-s3 --no-confirm-changeset --no-fail-on-empty-changeset \
  --parameter-overrides \
    "TmsApiKey=$(value TMS_API_KEY)" "AppSecret=$(value APP_SECRET)" "WebhookSecret=$(value WEBHOOK_SECRET)" \
    "OpsUsers=$(value OPS_USERS)" "PublicUrl=$(value PUBLIC_URL | grep . || echo -)" "OutreachCap=$(value OUTREACH_CAP)" \
    "Build=$(git rev-parse --short HEAD 2>/dev/null || echo dev)"

aws cloudformation describe-stacks --stack-name ndr-rescue --region "$AWS_REGION" --query 'Stacks[0].Outputs' --output table
