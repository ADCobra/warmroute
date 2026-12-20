# 0018. Feature flags in AppConfig, and a switchback test of the optimiser

**Status:** Accepted · 2026-12-19

## Context
A better optimiser must be tried on real nights without making any night less fair. Splitting volunteers into two groups does not work, because they all share one plan.

## Decision
Flags live in AWS AppConfig. Functions ask for changes once a minute. A change reaches 20% more of them every 4 minutes, then is watched for 10 minutes, and goes back by itself if the API error or plan-delay alarm fires. Without AppConfig the last known flags stay, or the defaults, which keep experiments off.

The experiment is a switchback: a city uses one version for a whole hour, chosen by a hash of city and hour. Both versions plan every change, so each plan is its own comparison. Version 2 is dropped on the spot when it is less fair. A rehearsal on 200 made-up nights comes first.

## Consequences
- Planning takes two runs while the experiment is on.
- The 95% range treats plans as independent. Plans from one night are related, so the true range is wider. Look at several nights before deciding.
- A normal rollout takes 30 minutes. To stop something at once, deploy with the `AppConfig.AllAtOnce` strategy.
- On AWS, flags are changed in AppConfig and not in the app.
