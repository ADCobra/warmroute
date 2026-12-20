# WarmRoute film: script and how to change it

The film is `video/warmroute-film.mp4` (2:55, 1080p, 30 fps) with subtitles in `video/warmroute-film.srt`. The limit is 3:00.

**What is real.** Every app screen is the deployed site in Mumbai, driven by a script, with sample data and the real forecast. The recorder pauses while AWS answers, so waits look shorter than they are. The `race` scene uses a build with the retry fix, talking to the live API; the site itself does not have that fix yet, so its own "Fire 100" button mostly shows errors. In the `ask` scene, Claude really wrote the answers, from the app's own prompts and tools and through its number checks, but outside Amazon Bedrock and on our computer, because Bedrock is still locked on our account. The replies are kept in `video/claude-replies.json` and the scene says "Claude preview". Film it again from the live site once Bedrock answers (leave out `FILM_PREVIEW`). The `live` scene is a real recording of the AWS console, cut and cropped so that the account number is not in it. The `aws` and `cold` scenes are animations.

| Time | Scene | On screen | Voice and caption |
|---|---|---|---|
| 0:00 | `cold` | Animation: three shelters, 77 people, 45 blankets, two scooters at one bag | It’s a December night in Ranchi. Three shelters, seventy-seven people, and only forty-five blankets. Two volunteers ride to the same bag. Another one just sits there. And nobody knows which shelter is worst off. |
| 0:14 | `title` | The app’s satellite map in 3D | So we built WarmRoute. It works out where each blanket should go, and redoes the plan when things change. |
| 0:21 | `fair` | Coordinator screen: columns, worst-off shelter, reasons | Each column is a shelter. Taller needs more. The colour is what’s already coming. Whoever has the least goes first. Then kids, older people, and anyone sleeping outside. And it tells you why, for every bundle. |
| 0:35 | `race` | Two volunteer screens claim B1; then 100 claims to the live API | This was the tricky part. Riya and Aman tap Claim on the same bundle, at the same time. Only one of them gets it. The other one is pointed to the next bundle. Then we sent a hundred claims at once, to the live server. One got through. Ninety-nine were turned away. |
| 0:52 | `gift` | A donation is recorded; one bundle moves | Someone else drops off twenty blankets at Station Road. WarmRoute moves only what it has to, and leaves everyone else alone. |
| 1:01 | `snap` | Cold snap to 3 °C: need doubles, alerts appear | Now it drops to three degrees. Under five, everyone needs two of each thing. So the need doubles, and any shelter running low shows up as an alert. |
| 1:11 | `checkin` | A Hinglish check-in is confirmed; the app switches to Hindi | A caretaker can just type it, in Hinglish. The app picks out the numbers, a person checks them, and the plan updates. It all works in Hindi too. |
| 1:21 | `ask` | Chat helper, then the night plan is drafted and approved | You can ask Claude things, and it answers from tonight’s numbers. It’ll draft a plan for the night as well. Someone still has to approve it. |
| 1:30 | `offline` | Two taps saved offline, then sent | Lost signal? Keep tapping. Your taps stay on the phone, and go out in order once you’re back online. |
| 1:37 | `routes` | Routes page, then the rewind slider | Sharing the stops takes about 71 kilometres of driving, not 213. And you can scroll back to see how the night went. |
| 1:46 | `aws` | Architecture animation | All of this runs on AWS. Amplify serves the app. API Gateway passes every tap to Lambda, which does the planning. Each bundle is one DynamoDB item, and a claim only saves if nobody got there first. Every change wakes the planner, and updates the phones. EventBridge checks the forecast each evening. Claude is built in, to answer questions and draft the plan. SNS sends alerts, and Location Service finds the roads. CloudWatch and X-Ray keep an eye on it. |
| 2:15 | `live` | Samina’s recording of the AWS console: DynamoDB, Lambda, CloudWatch, Amplify | Here it is in the AWS console. Every bundle is a row in DynamoDB. Eight Lambda functions do the work. Two alarms are red. That was our hundred-claim test. And Amplify has the site live. |
| 2:29 | `features` | Advanced features by status (see FEATURES.md) | Here’s the engineering underneath, marked by what’s really live. Green is running on AWS today. Blue, we’ve only run on our own computer. Orange is built into the code. And grey is simulated, like the WhatsApp and phone lines. |
| 2:44 | `close` | Impact page, then the logo | Tonight, this plan gets a blanket to forty-five people, and shows us who’s still waiting. WarmRoute. Every blanket counts. |

## The console recording

`bash video/console.sh <recording.mov>` cuts the raw recording into `video/clips/live.mp4`; then run `node video/make.mjs live`. The raw file shows the **account number** in the top bar, so never put it in the repository. Delete `clips/live.mp4` to go back to the drawn scene (its voice lines are different). Any other scene can be replaced the same way: save `video/clips/<scene>.mp4`.

## Making it again

```bash
npm run build --prefix frontend
FILM_WORK=video/work bash video/awsdata.sh   # real AWS data for the live scene
node video/make.mjs               # everything, about 5 minutes on an M4
node video/make.mjs race          # draw one scene again, then mix
node video/make.mjs --mix         # only the sound and the joining
```

- `FILM_SITE=` (empty) films the local build instead of the live site. `FILM_DIST=<folder>` films another build.
- The first run on a machine draws every scene, whichever command you use.
- The words are in `video/script.mjs`. Change a line and the voice, captions and pictures follow its new length.
- The voice is the macOS voice "Tara". `VOICE="Aman (English (India))" node video/make.mjs` uses another one (`say -v '?'` lists them). Every scene must be drawn again, because the timing changes.
- **Your own voice:** read every line in order with two seconds of silence after each, then run `node video/own.mjs <recording>` and `OWN_VOICE=1 node video/make.mjs`. The pictures and captions follow your timing.
- To talk over the film live instead, add `--mix --no-voice`: you get `warmroute-film-no-voice.mp4` with captions, music and effects, and you can talk over it.
- The music and sound effects are computed in `video/mix.mjs`, so there is nothing to license.
- It needs macOS, Google Chrome and ffmpeg. Set `FILM_WORK` to keep the temporary files somewhere else than `video/work`.

## Numbers to keep honest

- Shelter names, headcounts and donations are sample data.
- "71 kilometres, not 213" is what the Routes page shows with Amazon Location road distances: shared trips, compared with a separate trip for every bundle. The recorder stops if the page shows other numbers.
- "One got through, ninety-nine were turned away" is the app's own 100-claim run on the live API. The recorder stops on any other result.
- "Two alarms are red" is what the console showed on 20 December 2026, after the 100-claim tests hit the new account's limit of 10 requests at once.
