# Game days

Practise failures in staging before the cold season and once a month during it. One person runs the exercise, one is on call and sees only the alarms, one takes notes. Stop if anything outside staging is affected.

**None of these has been run on AWS yet.** The local equivalents of the first two are in the test suite.

| Exercise | How | What should happen |
|---|---|---|
| Lost races and errors | Deploy staging with `Chaos=conflict=0.1,error=0.05,lostAck=0.05`, then run `race-test.mjs` | 1 winner, 99 rejected. No bundle has two owners |
| Optimiser stops | Disable the Optimiser's event source, record a donation | Claims still work. `PlanLagAlarm` is silent (nothing is planned) but the status page says *degraded* within a minute. Re-enable it and the plan catches up |
| Rush of check-ins | Send 5,000 signed WhatsApp messages, all from one city, then 10 from another | API latency does not change. The 10 arrive before the 5,000 are finished |
| Wrong city | From the API function's role, take a `tenant=ranchi` session and read a `TENANT#dhanbad#` key | `AccessDeniedException` |
| Region failover | Follow [the runbook](runbooks/region-failover.md) from start to finish, then go back | Claims work in Hyderabad within 15 minutes of the decision |
| Bad release | Deploy a version that throws on `/state` | The canary rolls back by itself. The second cell is never touched |

Afterwards, write down what surprised you, what took longest, and one fix with an owner. Update the runbook the same day.
