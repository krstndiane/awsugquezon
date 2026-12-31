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

`{Stage}` is `Preview` (`preview.<domain>`) or `Production` (`<domain>`). They share no table, organizer accounts, secret, bucket or email identity. They do share the AWS account, its SES sending quota and suppression list, and the DNS zone.

### Preview approval gives production power

**Approving a preview deployment gives the same power as approving production.** Both use one deploy role, which works through the CDK bootstrap roles, and those have administrator rights in the whole account. The stage name only tells the script what to deploy. Code in a preview deployment could change or read production.

The protection is the approval itself. Therefore:

- The GitHub environments `preview` and `production` must have the **same required reviewers** and both be limited to `main`.
- Read the changes before approving preview as carefully as for production.

A separate AWS account for preview would remove this risk, because the preview role would not exist in the production account. Release 1 uses one account unless Dia decides otherwise. A move needs no change in the code:

1. In the new account, repeat "Prepare the account" with its own `AWS_ACCOUNT_ID` and `DEPLOY_ENVIRONMENTS=preview`. In the production account, deploy `CloudQuezon-Account` again with `DEPLOY_ENVIRONMENTS=production`.
2. Create a hosted zone for `preview.<domain>` in the new account and delegate it from the main zone.
3. In the GitHub environment `preview`, set its own `AWS_ACCOUNT_ID` and `HOSTED_ZONE_ID`. Environment values replace repository values.

## Commands

```bash
pnpm --filter @cloud-quezon/infra run synth       # templates, without an AWS account
pnpm --filter @cloud-quezon/infra run test
pnpm --filter @cloud-quezon/infra run deploy preview   # needs AWS access; normally run by GitHub
```

`synth` passes on only the few environment variables that programs need to start, so CDK cannot find AWS credentials on the computer. It always uses placeholder settings. Until `services/api/src/handlers` exists, it uses `stubs/`. A deployment with stubs, without a built site or with placeholder settings stops with an error.

## Settings

Environment variables. Empty or `TBA` means not decided. In GitHub, set them for the repository under **Settings > Secrets and variables > Actions**.

| Name                      | GitHub   | Meaning                                                                                                                                                                                   |
| ------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AWS_ACCOUNT_ID`          | Secret   | 12 digits. A secret only so public logs hide it                                                                                                                                           |
| `ALERT_EMAIL`             | Secret   | Gets alarm and budget email                                                                                                                                                               |
| `PREVIEW_RECIPIENTS`      | Secret   | The only addresses preview may email, separated by commas. Empty means only the SES mailbox simulator                                                                                     |
| `SITE_DOMAIN`             | Variable | For example `example.org`                                                                                                                                                                 |
| `HOSTED_ZONE_ID`          | Variable | Route 53 public hosted zone of `SITE_DOMAIN`                                                                                                                                              |
| `MAIL_FROM`               | Variable | Plain address at `SITE_DOMAIN`. Preview uses the same name at `preview.<domain>`                                                                                                          |
| `CONTACT_EMAIL`           | Variable | Public contact address                                                                                                                                                                    |
| `SOCIAL_LINKS`            | Variable | Passed to the site as `PUBLIC_SOCIAL_LINKS`                                                                                                                                               |
| `DATA_PROTECTION_OFFICER` | Variable | Passed to the site as `PUBLIC_DPO_NAME`                                                                                                                                                   |
| `PRODUCTION_TABLE_NAME`   | Variable | Leave unset. Names another table for production. **Write down the old value before changing it**, because it is the way back. Change it only as part of a plan, see "Restore member data" |
| `DEPLOY_ENVIRONMENTS`     | none     | GitHub environments that this account trusts. Default `preview,production`                                                                                                                |
| `GITHUB_SUBJECT_PREFIX`   | none     | Defaults to this repository. Set it if the repository is renamed, moved or recreated                                                                                                      |

## First deployment

### 1. AWS account

1. Use an account on the **paid plan**, not the AWS Free Tier "free plan". Accounts on the free plan [cannot use the CloudFront Free plan](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html#pricing-plan-account-constraints).
2. Turn on MFA for the root user and work with a separate administrator user.
3. Register the domain, or point an existing one at a Route 53 public hosted zone. Copy the hosted zone ID. If Route 53 is the registrar, it has already created the zone.

### 2. GitHub

1. Under **Settings > Environments**, create `preview` and `production`. In both, add the **same required reviewers**, at least Dia, and limit deployment branches to `main`. See "Preview approval gives production power" above.
2. Merge pull requests with a merge commit or by squashing, not by rebasing. Only states of `main` itself can be deployed, and rebasing would make every single commit of a pull request one of them.
3. Add the settings above.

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

### 4. Preview

Do these steps in order. Each needs the one before.

1. **Deploy.** In GitHub, open **Actions > Deploy > Run workflow**, keep the branch `main`, choose `preview` and leave the commit empty. When the checks pass, open the run's summary, look at the commit and its changes, then choose **Review deployments** and approve. The first run also waits for the certificate and for CloudFront.
2. **Join the CloudFront Free plan** as described in step 6. Until then, the firewall is billed by the hour.
3. **Alarms.** Open the "AWS Notification" email sent to `ALERT_EMAIL` and confirm the subscription. Until then, no alarm arrives.
4. **Email.** In the SES console, region Singapore, check that the identity `preview.<domain>` is **Verified**, with DKIM and the custom MAIL FROM domain successful.
5. **Test recipient.** Preview can email only the addresses in `PREVIEW_RECIPIENTS`. While SES is in its sandbox, each of them must also be verified: in SES, choose **Identities > Create identity > Email address** and open the link it sends. Write the address in the sign-up form exactly as in the setting, because capitals count. If you changed the setting, deploy preview again.
6. **Organizer account.** In the Cognito console, region Singapore, open the user pool `cloud-quezon-preview`, create a user with your own email and an emailed invitation, and add it to the group `lead`.
7. **Create the event.** In CloudShell, with the tools from step 3 and in `/tmp/site`:

   <!-- SEED-EVENT: the lead checks these arguments against services/api after T4 is merged. -->

   ```bash
   pnpm --filter @cloud-quezon/api run seed:event --table cloud-quezon-preview \
     --title "AWS User Group Quezon Kickoff" --date 2027-01-22 --limit 120 --region ap-southeast-1
   ```

   Add `--start-time 13:00` and `--venue "<text>"` only when they are decided. The ID stays `kickoff-2027`. The command uses your own AWS sign-in and never changes an existing event.

8. **Check the event.** The command below must show the title, the date and 120 places left.

   ```bash
   curl -s https://preview.<domain>/api/events
   ```

9. **Run the checks** in step 7, with `preview.<domain>`.
10. **Try it as a member.** Sign up with the test address, confirm, open the seat link, cancel, and delete the member at `/admin`. Also sign up as "María O'Neil" and "D'Souza" to see that the firewall accepts such names.

### 5. Production

Do the same with `production`, with these differences:

1. Deploy `production`, join the Free plan and confirm the second alarm subscription.
2. Check the SES identity `<domain>`, then choose **Request production access** on the SES **Account dashboard**, type **Transactional**. AWS gives a [first answer within 96 hours](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html), so do this as early as possible. Until approval, SES sends at most 200 emails a day, 1 a second, and only to verified addresses, so **do not open sign-up before it**. Afterwards, check that the daily quota covers a launch-day peak.
3. Create one user per organizer in the user pool `cloud-quezon-production`, each with their own email, and add each to one group: `lead`, `technical` or `organizer`. Never share an account. The organizer signs in at `/admin` within 3 days, sets a password of at least 12 characters and scans the code with an authenticator app.
4. Create the event with the command from step 4, but with `--table cloud-quezon-production`. Check it at `https://<domain>/api/events`.
5. Run the checks in step 7 with `<domain>`.

Before launch, look at **Service Quotas > AWS Lambda > Concurrent executions** in Singapore. New accounts start with a [reduced value](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html). If it is under 100, request more.

### 6. Join the CloudFront Free plan, by hand, for each distribution

1. Open the [CloudFront console](https://console.aws.amazon.com/cloudfront/v4/home), choose **Distributions** and open the one with the comment `AWS User Group Quezon production` (or `preview`).
2. Choose the option to select or manage its **pricing plan**, then **Free**, 0 US dollars a month.
3. If the console lists an unsupported feature, stop and report its name. The tests check for the known ones.
4. For production only, attach the Route 53 hosted zone under **Manage Plan**. This covers the zone's monthly fee.
5. Check that the distribution shows the Free plan and still has its web ACL.

An account can have 3 Free plans; this project uses 2. The console wording may differ slightly from the above, which follows the [AWS instructions](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html#pricing-plan-setup-existing). On the Free plan, do not add a sixth firewall rule or cache behavior, a CAPTCHA, a custom firewall response, access logs or custom CloudFront policies.

### 7. Checks

Use the stage's domain and the `ApiUrl` output of its App stack. The event must exist.

```bash
curl -sI https://<domain>/ | grep -iE '^HTTP|content-security|strict-transport'   # 200 and both headers
curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/no-such-page             # 404
curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/api/events               # 200
curl -s -o /dev/null -w '%{http_code}\n' https://<domain>/api/admin/members        # 401
curl -s -o /dev/null -w '%{http_code}\n' <ApiUrl>/api/events                       # 403, bypasses CloudFront
```

Then sign in at `/admin` with the account created earlier and load the member list. This proves that CloudFront passes the `Authorization` header to the API.

## Deployment logs

GitHub Actions logs are public. CDK names email addresses in its list of changes, in resource names and in errors, including addresses that were just removed. In GitHub Actions, the deployment therefore shows no list of changes, and of CDK's output only stack names, resource types, their status and a few known error words. If a deployment fails, open CloudFormation in the AWS console, choose the stack, then **Events**. For the certificate and firewall, switch to N. Virginia.

To see the changes in advance, a person with AWS access runs `pnpm exec cdk diff` in `infra` in CloudShell, with the same settings as in GitHub. Do not copy its output into an issue or pull request.

## Rollback

CloudFormation undoes a failed deployment of a stack by itself. To undo a deployment that succeeded:

1. Open the list of Deploy runs. Each name shows the commit and stage. Copy the full hash of the last good one for that stage.
2. Run **Deploy** from the branch `main` with the same stage and that hash in **commit**.
3. Before approving, open the run's summary. It shows the commit, its date and title, how many newer states of `main` it leaves out, and links to the changes. The job waiting for approval also has the commit and stage in its name.
4. Approve, then repeat the checks in step 7.

The workflow accepts only states that `main` itself had. It refuses commits from inside a merged pull request, because nobody reviewed those one by one.

This brings back code, pages and infrastructure. It does not change member data. Before rolling back past a change to stored data, check that the older code can read it.

If a stack shows `UPDATE_ROLLBACK_FAILED`, open CloudShell as in "Prepare the account", read the first failed event and run `pnpm exec cdk rollback <stack>`. Then deploy again.

## Restore member data

DynamoDB can restore any second of the last 35 days, always [into a new table](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/PointInTimeRecovery.Tutorial.html). The **live table stays in use**. Only the affected members are copied back into it, so everything that happened since stays correct.

Have a second person check each step, and write down what was changed and why. Nothing here has been tried in a real account, so practice in preview with made-up data first. Do not run a deployment between stopping and reopening.

If the live table is unusable as a whole, or audit records are lost, **these steps are not enough**. Stop the stage as in step 1 and leave it stopped. Make a plan together with the technical organizer and an agent before changing anything. Without the audit records, nobody can tell which members asked to be deleted.

Open CloudShell in Singapore, install the tools as in "Prepare the account" above, stay in `/tmp/site`, and set:

```bash
STAGE=production                      # preview when practicing
LIVE=cloud-quezon-$STAGE              # or the value of PRODUCTION_TABLE_NAME, if it is set
COPY=$LIVE-copy-20270115              # today's date
```

1. **Stop.** This stops the whole API, including the organizer page, and the cleanup schedule. The pages of the site stay up.

   ```bash
   pnpm --filter @cloud-quezon/infra run maintenance "$STAGE" stop
   ```

   Go on only if it ends with `Confirmed`, and after waiting as long as it says. If it reports an error, some parts may still run. Solve the cause and run it again. `status` instead of `stop` shows the state and changes nothing.

2. **Restore a copy** from the last moment before the damage. The time is UTC, which is Philippine time minus 8 hours.

   ```bash
   aws dynamodb restore-table-to-point-in-time --region ap-southeast-1 \
     --source-table-name "$LIVE" --target-table-name "$COPY" --restore-date-time 2027-01-15T02:30:00Z
   aws dynamodb wait table-exists --region ap-southeast-1 --table-name "$COPY"   # run again if it gives up
   ```

3. **Check both tables.** This only reads.

   ```bash
   pnpm --filter @cloud-quezon/api run check:table --region ap-southeast-1 --table "$LIVE"
   pnpm --filter @cloud-quezon/api run check:table --region ap-southeast-1 --table "$COPY"
   ```

   List the affected members: those the check names, and those known to be missing. Problems in the copy need care too, because a restore can contain [part of a transaction](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transaction-apis.html).

4. **Restore the affected members, one at a time.** The first command shows what would be restored, the second does it.

   ```bash
   MEMBER=...                          # the member's ID
   pnpm --filter @cloud-quezon/api run restore:member --region ap-southeast-1 --from "$COPY" --table "$LIVE" --member "$MEMBER"
   pnpm --filter @cloud-quezon/api run restore:member --region ap-southeast-1 --from "$COPY" --table "$LIVE" --member "$MEMBER" --yes
   ```

   - It adds what is missing and never overwrites a record. If a record exists but its contents are wrong, ask the technical organizer and an agent before reopening.
   - It refuses a member that the audit log shows as deleted, unless you confirm with `--deletion-was-a-mistake`. Do that only if you know it was one. Otherwise the person asked to be removed.
   - If there is no free seat, it puts the person on the waiting list. It never takes a seat from someone else.

5. **Correct the counters.** The first command shows the correction, the second makes it.

   ```bash
   pnpm --filter @cloud-quezon/api run check:table --region ap-southeast-1 --table "$LIVE" --fix-counters
   pnpm --filter @cloud-quezon/api run check:table --region ap-southeast-1 --table "$LIVE" --fix-counters --yes
   ```

6. **Check the live table again**, with the first command of step 3. If it still reports a problem, or a member on your list is not restored, **do not reopen**. Ask the technical organizer and an agent.

7. **Reopen**, and go on only if it ends with `Confirmed`.

   ```bash
   pnpm --filter @cloud-quezon/infra run maintenance "$STAGE" reopen
   ```

   Then compare the members and seats at `/admin` with your list, and run the checks of "First deployment". Within 10 minutes, cleanup may promote people and send tickets that were waiting. If something is wrong, stop again.

8. **Delete the copy** when nothing else is needed from it. It contains people who asked to be deleted, so do not keep it longer than necessary. Check the name before running this.

   ```bash
   echo "$COPY"
   aws dynamodb delete-table --region ap-southeast-1 --table-name "$COPY"
   ```

Cognito accounts have no backup. Production has deletion protection; if accounts are lost, create them again. The website needs no backup, because it is rebuilt from Git.

## Operations

- **Organizers.** For a lost phone or an expired invitation, delete the Cognito user and create it again. Remove the user when someone leaves.
- **Event details.** To change the start time, venue, status or limit, use `pnpm --filter @cloud-quezon/api run update:event` in CloudShell. It shows the old and new values and writes only with `--yes`. Look up its options in `services/api` first. Do not edit the event record by hand.
- **Cleanup** runs every 10 minutes. It deletes sign-ups that were not confirmed within 7 days, finishes interrupted promotions and sends tickets that were saved but not sent. Its settings make a run end before the next one starts. AWS can in rare cases start the same run twice, so the code must also tolerate that.
- **DMARC** starts at `p=none`, which reports but does not block. When the group's own mailbox passes SPF or DKIM for this domain, change it to `p=quarantine` in `src/email.ts`.
- **Preview email** goes only to `PREVIEW_RECIPIENTS`. SES keeps one suppression list for the whole account, so a listed address that bounces in preview is also blocked in production.
- **Alarms** go to `ALERT_EMAIL`: API errors, failed cleanup, email that could not be sent, bounces, complaints, refused email, and the account's bounce and complaint rates. SES stops sending to addresses that bounced or complained. To send to one again, remove it from the suppression list in the SES console.
- **Firewall.** One IP address may make 1,000 API requests in 5 minutes. A school, office or mobile network can put many people behind one address. About 8 requests per person leaves room for about 120 people doing everything within 5 minutes. Pages are not limited. A blocked person gets a 403 and can continue a few minutes after the traffic drops. If a legitimate group is blocked, raise `apiRequestsPerIp` in `src/edge-stack.ts`.
- **API limits.** Each route has its own target of 20 requests a second, with bursts of 40. Sign-up has 2 a second, with bursts of 20, because each one sends an email. Beyond that the API answers 429. These are [targets, not guaranteed ceilings](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-throttling.html), and there is no limit for all routes together: the 9 routes could reach about 160 a second. In practice, the Lambda concurrency of the account is the shared limit. If a whole room signs up at once, some people must press the button again. Raise `joinThrottle` in `src/app-stack.ts` before such an event.
- **Logs** are kept for 30 days (`logRetentionDays` in `src/config.ts`). Dia still has to decide this period. API access logs contain no IP address, query string or user. CDK's own helper functions (`CustomCrossRegionExportReader`, `CustomCrossRegionExportWriter` and, in preview, `CustomS3AutoDeleteObjects`) run only during a deployment. CDK offers no retention setting for them, so AWS keeps their logs until someone deletes them. They contain names of AWS resources and no member data.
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
