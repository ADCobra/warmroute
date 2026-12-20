# WarmRoute film: script and how to change it

The film is `video/warmroute-film.mp4` (2:48, 1080p, 30 fps) with subtitles in `video/warmroute-film.srt`. The limit is 3:00.

**What is real.** Every app screen is the real app, run locally with the sample data and driven by a script. The map flights, zooms and labels are added on top. The AWS part is an animation drawn from `infra/template.yaml`, because nothing had been deployed when it was made. The film never says the app is already live on AWS.

| Time | Scene | On screen | Voice and caption |
|---|---|---|---|
| 0:00 | `cold` | Animation: three shelters, 77 people, 45 blankets, two scooters at one pickup | It’s a winter night in Ranchi. Three shelters. Seventy-seven people. Only forty-five blankets. Two volunteers drive to the same pickup, while another bag waits. And nobody can see which shelter is furthest behind. |
| 0:15 | `title` | The app’s satellite map in 3D, flying in over Ranchi | This is WarmRoute. It decides where every blanket goes, fairly, and plans again in seconds when the night changes. |
| 0:22 | `fair` | Coordinator screen: 3D columns, the worst-off shelter, the reasons list | Each column is a shelter. The height is what people need tonight. The colour is what’s on the way. The worst-off shelter comes first. Children, older people, and people sleeping outdoors break the ties. And every decision comes with a reason. |
| 0:39 | `race` | Two real volunteer screens claim bundle B1; then the app’s own 100-claim run | Now, the hard part. Riya and Aman tap Claim on the same bundle, at the same moment. Exactly one wins. The other is told at once, and offered the next bundle. Then we fired a hundred claims together. One success. Ninety-nine rejections. |
| 0:55 | `gift` | An outside donation is recorded; one bundle moves, twelve stay | Another group drops twenty blankets at Station Road. WarmRoute moves only what has to move. Everyone else keeps their directions. |
| 1:05 | `snap` | Cold snap to 3 °C: need doubles, low-stock alerts appear | Then the temperature falls to three degrees. Below five, everyone needs two of each item. Need doubles, the plan is checked again, and shelters that run low raise an alert. |
| 1:16 | `checkin` | A Hinglish check-in is read and confirmed; the app switches to Hindi | A caretaker sends one line in Hinglish. WarmRoute reads the numbers, a person confirms, and the plan updates. And the whole app speaks Hindi. |
| 1:26 | `ask` | The chat helper answers a Hinglish question; the night plan is drafted and approved | Just ask, and it answers from tonight’s live numbers. It drafts the night’s plan too, in two languages. But a person always approves it. |
| 1:36 | `offline` | Offline: two taps saved, then sent in order | No signal? Keep going. Every tap is saved on the phone, and sent in order when the network is back. |
| 1:44 | `routes` | Tonight’s routes; then the timeline is dragged back and forward | One trip covers many stops: about 37 kilometres, instead of 125. And you can rewind the night, to any moment. |
| 1:54 | `aws` | Architecture animation, service by service | Here’s how it’s built on AWS. Amplify hosts the app. API Gateway calls Lambda, which runs the planning engine. DynamoDB keeps one item per bundle, and a conditional write lets only one claim through. Its stream wakes the optimiser, and updates every phone live. EventBridge checks the forecast before nightfall. Claude, on Amazon Bedrock, reads check-ins and drafts the plan. SNS sends the alerts. Location Service finds the roads. And CloudWatch and X-Ray watch everything. |
| 2:25 | `proof` | The DynamoDB condition from `backend/src/table.ts`; the model checker page | This one condition stops double claims. A model checker tries every possible order of three phones racing. Take the condition away, and it finds the double claim. |
| 2:36 | `close` | Impact page, then the logo | Tonight, forty-five people get a blanket, and we know exactly who still needs one. WarmRoute. When relief is scarce, every blanket counts. |

## After the deploy: what to record again

Only the first one is worth delaying the submission for.

1. **Add a live AWS scene (most important).** Record about 7 seconds of the AWS console, a little over 2 seconds each: the claimed bundle in DynamoDB **Explore items**, the EventBridge schedules, the CloudWatch dashboard with alarms OK. Save it as `video/clips/live.mp4` and run `node video/make.mjs live`. The scene, its voice line and its captions appear after the architecture scene by themselves, and the film becomes 2:55. Only the first 6.5 seconds of the clip are used. Hide the account number first.
2. **`snap`:** the alert card says "shown here only" in the local app. After the deploy it can show the real SNS email arriving.
3. **`ask` and `checkin`:** locally the built-in rules answer and the screen says so. After the deploy, Claude on Amazon Bedrock answers.
4. **`routes`:** the kilometres are straight-line distances locally. With Location Service they are road distances, so say the new numbers.
5. **`race`:** run `backend/scripts/race-test.mjs` against the deployed address and check that it still says 1 success and 99 rejections.

For 2 to 5, record the screen, save it in `video/clips/` (make the folder) as `<scene>.mp4` and run `node video/make.mjs <scene>`. Your clip takes the place of that scene's picture. The voice, captions and music stay. A clip that is too short holds on its last frame.

## Making it again

```bash
npm run build --prefix frontend   # the film uses the built app
node video/make.mjs               # everything, about 5 minutes on an M4
node video/make.mjs race          # draw one scene again, then mix
node video/make.mjs --mix         # only the sound and the joining
```

- The first run on a machine draws every scene, whichever command you use.
- The words are in `video/script.mjs`. Change a line and the voice, captions and pictures follow its new length.
- The voice is the macOS voice "Tara". `VOICE="Aman (English (India))" node video/make.mjs` uses another one (`say -v '?'` lists them). Every scene must be drawn again, because the timing changes.
- For your own voice, add `--mix --no-voice`: you get `warmroute-film-no-voice.mp4` with captions, music and effects, and you can talk over it.
- The music and sound effects are computed in `video/mix.mjs`, so there is nothing to license.
- It needs macOS, Google Chrome and ffmpeg. Set `FILM_WORK` to keep the temporary files somewhere else than `video/work`.

## Numbers to keep honest

- Shelter names, headcounts and donations are sample data.
- "About 37 kilometres, instead of 125" is what the Routes page shows at 7 PM in the sample data: one shared trip for each volunteer, compared with a separate trip for every bundle. The recorder stops if the page shows other numbers.
- "One success, ninety-nine rejections" is the app's own 100-claim run, and `backend/scripts/race-test.mjs` gives the same result over HTTP on the local server.
- "A model checker tries every possible order of three phones racing" refers to the protocol model in the app, not to AWS itself.
