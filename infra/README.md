# AWS infrastructure

AWS CDK app for the website, API, email, organizer sign-in and alarms. Facts and prices were checked in AWS and GitHub documentation on December 31, 2026. Nothing here has been deployed to a real account yet.

Creating or changing anything in AWS needs Dia's approval (brief, section 8).

## Stacks

| Stack                      | Region         | Contents                                                                   |
| -------------------------- | -------------- | -------------------------------------------------------------------------- |
| `CloudQuezon-Account`      | us-east-1      | Budget alert at 10 US dollars a month, deploy role for GitHub Actions      |
| `CloudQuezon-{Stage}-Edge` | us-east-1      | Certificate and firewall for CloudFront                                    |
| `CloudQuezon-{Stage}-Data` | ap-southeast-1 | DynamoDB table and Cognito organizer accounts                              |
| `CloudQuezon-{Stage}-App`  | ap-southeast-1 | Site bucket, CloudFront, API, functions, email domain, DNS records, alarms |

`{Stage}` is `Preview` (`preview.<domain>`) or `Production` (`<domain>`). They share no table, accounts, secret, bucket or email identity. They do share the AWS account, its SES sending quota and suppression list, and the DNS zone.

## Commands

```bash
pnpm --filter @cloud-quezon/infra run synth       # templates, without an AWS account
pnpm --filter @cloud-quezon/infra run test
pnpm --filter @cloud-quezon/infra run deploy preview   # needs AWS access; normally run by GitHub
```

`synth` hides any AWS credentials on the computer from CDK. Until `services/api/src/handlers` exists, it uses `stubs/`. A deployment with stubs, without a built site or with placeholder settings stops with an error.

## Settings

Environment variables. Empty or `TBA` means not decided. In GitHub, set them for the repository under **Settings > Secrets and variables > Actions**.

| Name                      | GitHub   | Meaning                                                                                                    |
| ------------------------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| `AWS_ACCOUNT_ID`          | Secret   | 12 digits. A secret only so public logs hide it                                                            |
| `ALERT_EMAIL`             | Secret   | Gets alarm and budget email                                                                                |
| `SITE_DOMAIN`             | Variable | For example `example.org`                                                                                  |
| `HOSTED_ZONE_ID`          | Variable | Route 53 public hosted zone of `SITE_DOMAIN`                                                               |
| `MAIL_FROM`               | Variable | Plain address at `SITE_DOMAIN`. Preview uses the same name at `preview.<domain>`                           |
| `CONTACT_EMAIL`           | Variable | Public contact address                                                                                     |
| `SOCIAL_LINKS`            | Variable | Passed to the site as `PUBLIC_SOCIAL_LINKS`                                                                |
| `DATA_PROTECTION_OFFICER` | Variable | Passed to the site as `PUBLIC_DPO_NAME`                                                                    |
| `PRODUCTION_TABLE_NAME`   | Variable | Leave unset. Used only after a restore                                                                     |
| `GITHUB_SUBJECT_PREFIX`   | none     | Defaults to this repository. Change it in `src/config.ts` if the repository is renamed, moved or recreated |

## First deployment

### 1. AWS account

1. Use an account on the **paid plan**, not the AWS Free Tier "free plan". Accounts on the free plan [cannot use the CloudFront Free plan](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html#pricing-plan-account-constraints).
2. Turn on MFA for the root user and work with a separate administrator user.
3. Register the domain, or point an existing one at a Route 53 public hosted zone. Copy the hosted zone ID. If Route 53 is the registrar, it has already created the zone.

### 2. GitHub

1. Under **Settings > Environments**, create `preview` and `production`. In both, add Dia as a **required reviewer** and limit deployment branches to `main`. Both need this, because the two stages use one deploy role.
2. Add the settings above.

Required reviewers work on private repositories [only with GitHub Enterprise](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments#required-reviewers). If the repository becomes private on another plan, deployments lose their approval step. Remove the `CloudQuezon-Account` deploy role first, or keep the repository public.

### 3. Prepare the account, once

Sign in to the AWS console as the administrator, open CloudShell and run this with the real values. It needs `main` to be pushed.

```bash
export AWS_ACCOUNT_ID=123456789012
export ALERT_EMAIL=alerts@example.org

npm install --prefix /tmp/tools node@26 pnpm@10.34.7
export PATH=/tmp/tools/node_modules/.bin:$PATH
git clone https://github.com/krstndiane/awsugquezon.git /tmp/site
cd /tmp/site && pnpm install --frozen-lockfile
cd infra

pnpm exec cdk bootstrap "aws://$AWS_ACCOUNT_ID/ap-southeast-1" "aws://$AWS_ACCOUNT_ID/us-east-1"
pnpm exec cdk diff CloudQuezon-Account
pnpm exec cdk deploy CloudQuezon-Account
```

If the account already has a GitHub identity provider for `token.actions.githubusercontent.com`, the last command fails, because an account can have only one. Ask the infrastructure agent to reuse it.

### 4. Deploy preview, then production

1. In GitHub, open **Actions > Deploy > Run workflow**, keep the branch `main`, choose `preview` and leave the commit empty.
2. When the checks pass, choose **Review deployments** and approve. The first run also waits for the certificate and for CloudFront.
3. Open the "AWS Notification" email sent to `ALERT_EMAIL` and confirm the subscription. Until then, no alarm arrives. Each stage sends its own.
4. Join the CloudFront Free plan (step 5) right after each first deployment. Until then, the firewall is billed by the hour.
5. Create the event record with the API's `seed:event` script.
6. Run the checks in step 8.
7. Repeat with `production`.

### 5. Join the CloudFront Free plan, by hand, for each distribution

1. Open the [CloudFront console](https://console.aws.amazon.com/cloudfront/v4/home), choose **Distributions** and open the one with the comment `AWS User Group Quezon production` (or `preview`).
2. Choose the option to select or manage its **pricing plan**, then **Free**, 0 US dollars a month.
3. If the console lists an unsupported feature, stop and report its name. The tests check for the known ones.
4. For production only, attach the Route 53 hosted zone under **Manage Plan**. This covers the zone's monthly fee.
5. Check that the distribution shows the Free plan and still has its web ACL.

An account can have 3 Free plans; this project uses 2. The console wording may differ slightly from the above, which follows the [AWS instructions](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html#pricing-plan-setup-existing). On the Free plan, do not add a sixth firewall rule or cache behavior, a CAPTCHA, a custom firewall response, access logs or custom CloudFront policies.

### 6. Email approval

1. In the SES console, region Singapore, check that the identity `<domain>` is **Verified** and that DKIM and the custom MAIL FROM domain are successful.
2. On **Account dashboard**, choose **Request production access**, type **Transactional**. AWS gives a [first answer within 96 hours](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html), so ask as soon as the domain is verified.
3. Until approval, SES sends at most 200 emails a day, 1 a second, and only to verified addresses. To test preview, verify your own address as an identity first.
4. Confirm that the daily quota after approval covers a launch-day peak.

DMARC starts at `p=none`, which reports but does not block. When the group's own mailbox passes SPF or DKIM for this domain, change it to `p=quarantine` in `src/email.ts`.

### 7. Organizer accounts

1. In the Cognito console, region Singapore, open the user pool `cloud-quezon-production` and create one user per organizer, with their own email and an emailed invitation. Never share an account.
2. Add each user to one group: `lead`, `technical` or `organizer`.
3. The organizer opens `/admin`, signs in within 3 days, sets a password of at least 12 characters and scans the code with an authenticator app.
4. For a lost phone, delete the user and create it again. Do the same to replace an expired invitation. Remove the user when someone leaves.

### 8. Checks after each first deployment

Use the domain and the `ApiUrl` output of the App stack.

```bash
curl -sI https://<domain>/ | grep -iE '^HTTP|content-security|strict-transport'   # 200 and both headers
curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/no-such-page             # 404
curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/api/events               # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/api/admin/members        # 401
curl -s -o /dev/null -w '%{http_code}\n' <ApiUrl>/api/events                       # 403, bypasses CloudFront
```

Then sign in at `/admin` and load the member list. This proves that CloudFront passes the `Authorization` header to the API.

New AWS accounts start with [reduced Lambda concurrency](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html). Before launch, look at **Service Quotas > AWS Lambda > Concurrent executions** in Singapore. If it is under 100, request more.

## Rollback

CloudFormation undoes a failed deployment of a stack by itself. To undo a deployment that succeeded:

1. Find the last good commit on `main` in the list of Deploy runs and copy its full hash.
2. Run **Deploy** with the same stage and that hash in **commit**, and approve it.
3. Repeat the checks in step 8.

This brings back code, pages and infrastructure. It does not change member data. Before rolling back past a change to stored data, check that the older code can read it.

If a stack shows `UPDATE_ROLLBACK_FAILED`, open CloudShell as in step 3, read the first failed event and run `pnpm exec cdk rollback <stack>`. Then deploy again.

## Restore member data

Use this if records were deleted or damaged by mistake. DynamoDB can restore any second of the last 35 days, always [into a new table](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/PointInTimeRecovery.Tutorial.html). The current table stays as it is.

1. **Stop changes.** In the Lambda console, region Singapore, open each production function whose name contains `join`, `confirm`, `seat`, `admindelete` or `cleanup` and choose **Throttle**. The site's pages stay up, but forms show an error.
2. **Restore** in CloudShell. The time is UTC, which is Philippine time minus 8 hours. Choose the last moment before the damage. If `PRODUCTION_TABLE_NAME` is already set from an earlier restore, use that table as the source.

   ```bash
   export AWS_REGION=ap-southeast-1
   NEW=cloud-quezon-production-restored-20270115   # today's date
   aws dynamodb restore-table-to-point-in-time \
     --source-table-name cloud-quezon-production --target-table-name "$NEW" \
     --restore-date-time 2027-01-15T02:30:00Z
   aws dynamodb wait table-exists --table-name "$NEW"
   ```

   If the wait command gives up, run it again. A restore has no fixed duration.

3. **Turn protections back on.** A restored table does not have them.

   ```bash
   aws dynamodb update-time-to-live --table-name "$NEW" \
     --time-to-live-specification Enabled=true,AttributeName=expiresAt
   aws dynamodb update-continuous-backups --table-name "$NEW" \
     --point-in-time-recovery-specification PointInTimeRecoveryEnabled=true,RecoveryPeriodInDays=35
   aws dynamodb update-table --table-name "$NEW" --deletion-protection-enabled
   ```

4. **Compare** the two tables in the DynamoDB console: the event's `placesTaken`, and the newest members.
5. **Repeat deletions.** People deleted after the chosen time are back in the restored table. Read the `AUDIT#<year-month>` records in the old table, and delete those members again at `/admin` once step 7 is done. This is a privacy duty.
6. **Switch.** In GitHub, set the variable `PRODUCTION_TABLE_NAME` to the new name, run **Deploy** for `production` and approve it.
7. **Allow changes again.** In each function from step 1, open **Configuration > Concurrency** and choose **Use unreserved account concurrency**. Then run the checks in step 8 of the first deployment.
8. Sign-ups made between the chosen time and step 1 exist only in the old table. Keep that table until they are handled. Then ask the infrastructure agent to remove it, because it also contains personal data.

Practice this once with made-up data before launch: restore `cloud-quezon-preview` to a new name, look at it and delete the copy.

Cognito accounts have no backup. Production has deletion protection; if accounts are lost, create them again. The website needs no backup, because it is rebuilt from Git.

## Operations

- **Alarms** go to `ALERT_EMAIL`: API errors, failed cleanup, email that could not be sent, bounces, complaints, refused email, and the account's bounce and complaint rates. SES stops sending to addresses that bounced or complained. To send to one again, remove it from the suppression list in the SES console.
- **Firewall.** One IP address may make 1,000 API requests in 5 minutes. A school, office or mobile network can put many people behind one address. About 8 requests per person leaves room for about 120 people doing everything within 5 minutes. Pages are not limited. A blocked person gets a 403 and can continue a few minutes after the traffic drops. If a legitimate group is blocked, raise `apiRequestsPerIp` in `src/edge-stack.ts`.
- **API limits.** 20 requests a second in total, with bursts of 40. Sign-up allows 2 a second, with bursts of 20, because each one sends an email. Beyond that the API answers 429. If a whole room signs up at once, some people must press the button again. Raise `joinThrottle` in `src/app-stack.ts` before such an event.
- **Logs** are kept for 30 days (`logRetentionDays` in `src/config.ts`). Dia still has to decide this period. API access logs contain no IP address, query string or user.
- **Replace the origin secret** by changing `OriginSecret1` to `OriginSecret2` in `src/app-stack.ts` and deploying. API requests can fail with 403 for some minutes while CloudFront updates, so do it at a quiet hour.
- **Remove preview:** cancel its CloudFront plan first, then run `pnpm exec cdk destroy CloudQuezon-Preview-App CloudQuezon-Preview-Data CloudQuezon-Preview-Edge` in CloudShell. This deletes preview's data.

## Monthly cost

For 500 members and 4,000 emails in Singapore, in US dollars, before tax and without the domain. It assumes 50,000 API requests, 100,000 database writes and 200,000 reads, which is generous for this size. Free allowances for Lambda are not deducted.

| Item                               | Calculation                                                       | Production | Preview, nearly idle |
| ---------------------------------- | ----------------------------------------------------------------- | ---------: | -------------------: |
| CloudFront, firewall, DNS          | Free plan, zone attached to production                            |       0.00 |                 0.00 |
| Email (SES Essentials)             | 4,000 × 0.16 / 1,000, plus about 0.08 GB × 0.12                   |       0.65 |                 0.00 |
| Secrets Manager                    | 1 secret × 0.40                                                   |       0.40 |                 0.40 |
| Lambda                             | 50,000 × 0.5 GB × 0.5 s × 0.0000133334, plus 50,000 × 0.0000002   |       0.18 |                 0.00 |
| DynamoDB                           | 0.1 M × 0.71, plus 0.2 M × 0.1425, plus backup of under 0.1 GB    |       0.12 |                 0.00 |
| API Gateway                        | 0.05 M × 1.25                                                     |       0.06 |                 0.00 |
| CloudWatch                         | 14 alarms, 10 free, 4 × 0.10; up to 4 more metrics if email fails |       0.00 |                 0.40 |
| Cognito, S3, KMS, EventBridge, SNS | Within free allowances at this size                               |       0.00 |                 0.00 |
| **Total**                          |                                                                   |   **1.41** |             **0.80** |

Expect about **2 to 3 US dollars a month** for both, well under the 10 dollar alert.

The CloudFront Free plan matters most. Without it, each stage pays 9.00 a month for its firewall (5.00 for the web ACL and 1.00 for each of 4 rules), plus 0.50 for the DNS zone. Two stages outside the plan would pass the budget alert.

Sources: [CloudFront plans](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html), [SES](https://aws.amazon.com/ses/pricing/), [Cognito](https://aws.amazon.com/cognito/pricing/), [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/), and the public AWS price lists at `https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<service>/current/ap-southeast-1/index.csv` for `AWSLambda`, `AmazonDynamoDB`, `AmazonApiGateway`, `AWSSecretsManager`, `AmazonCloudWatch` and `AmazonSES`; `awswaf` in `us-east-1`; and `AmazonRoute53`. The number of requests and the email size are assumptions, not measurements.
