import { existsSync } from 'node:fs';
import { join } from 'node:path';

/*
 * The film, scene by scene. `cap` is the caption; `say` is only needed where the voice should read it differently.
 * Change a line here and run `node video/make.mjs`: voice, captions and picture all follow the new length.
 */
const ALL = [
  { id: 'cold', lead: 0.9, tail: 0.4, lines: [
    { cap: 'It’s a December night in Ranchi.' },
    { cap: 'Three shelters, seventy-seven people, and only forty-five blankets.' },
    { cap: 'Two volunteers ride to the same bag. Another one just sits there.' },
    { cap: 'And nobody knows which shelter is worst off.' },
  ] },
  { id: 'title', lead: 0.4, tail: 0.5, lines: [
    { cap: 'So we built WarmRoute.', say: 'So we built Warm Route.' },
    { cap: 'It works out where each blanket should go, and redoes the plan when things change.' },
  ] },
  { id: 'fair', chapter: 'Who goes first', lead: 0.5, tail: 1.4, lines: [
    { cap: 'Each column is a shelter. Taller needs more. The colour is what’s already coming.' },
    { cap: 'Whoever has the least goes first. Then kids, older people, and anyone sleeping outside.' },
    { cap: 'And it tells you why, for every bundle.' },
  ] },
  { id: 'race', chapter: 'Two people, one bundle', lead: 0.4, tail: 0.5, lines: [
    { cap: 'This was the tricky part. Riya and Aman tap Claim on the same bundle, at the same time.' },
    { cap: 'Only one of them gets it. The other one is pointed to the next bundle.' },
    { cap: 'Then we sent a hundred claims at once, to the live server.' },
    { cap: 'One got through. Ninety-nine were turned away.' },
  ] },
  { id: 'gift', chapter: 'Then the night changes', lead: 0.5, tail: 0.9, lines: [
    { cap: 'Someone else drops off twenty blankets at Station Road.' },
    { cap: 'WarmRoute moves only what it has to, and leaves everyone else alone.', say: 'Warm Route moves only what it has to, and leaves everyone else alone.' },
  ] },
  { id: 'snap', chapter: 'Then the night changes', lead: 0.4, tail: 0.5, lines: [
    { cap: 'Now it drops to three degrees.' },
    { cap: 'Under five, everyone needs two of each thing.' },
    { cap: 'So the need doubles, and any shelter running low shows up as an alert.' },
  ] },
  { id: 'checkin', chapter: 'Just text it', lead: 0.6, tail: 1.0, lines: [
    { cap: 'A caretaker can just type it, in Hinglish.' },
    { cap: 'The app picks out the numbers, a person checks them, and the plan updates.' },
    { cap: 'It all works in Hindi too.' },
  ] },
  { id: 'ask', chapter: 'Ask it', lead: 0.6, tail: 1.2, lines: [
    { cap: 'You can ask Claude things, and it answers from tonight’s numbers.' },
    { cap: 'It’ll draft a plan for the night as well. Someone still has to approve it.' },
  ] },
  { id: 'offline', chapter: 'No signal', lead: 0.5, tail: 1.0, lines: [
    { cap: 'Lost signal? Keep tapping.' },
    { cap: 'Your taps stay on the phone, and go out in order once you’re back online.' },
  ] },
  { id: 'routes', chapter: 'One trip', lead: 0.5, tail: 1.0, lines: [
    { cap: 'Sharing the stops takes about {km} kilometres of driving, not {alone}.' },
    { cap: 'And you can scroll back to see how the night went.' },
  ] },
  { id: 'aws', chapter: 'How it runs on AWS', lead: 0.5, tail: 0.5, lines: [
    { cap: 'All of this runs on AWS.', say: 'All of this runs on A W S.' },
    { cap: 'Amplify serves the app. API Gateway passes every tap to Lambda, which does the planning.', say: 'Amplify serves the app. A P I Gateway passes every tap to Lambda, which does the planning.' },
    { cap: 'Each bundle is one DynamoDB item, and a claim only saves if nobody got there first.', say: 'Each bundle is one Dynamo D B item, and a claim only saves if nobody got there first.' },
    { cap: 'Every change wakes the planner, and updates the phones.' },
    { cap: 'EventBridge checks the forecast each evening.', say: 'Event Bridge checks the forecast each evening.' },
    { cap: 'Claude is built in, to answer questions and draft the plan.' },
    { cap: 'SNS sends alerts, and Location Service finds the roads.', say: 'S N S sends alerts, and Location Service finds the roads.' },
    { cap: 'CloudWatch and X-Ray keep an eye on it.', say: 'Cloud Watch and X-Ray keep an eye on it.' },
  ] },
  { id: 'live', chapter: 'Live on AWS', lead: 0.5, tail: 0.8, lines: [
    { cap: 'Here it is in the AWS console. Every bundle is a row in DynamoDB.', say: 'Here it is in the A W S console. Every bundle is a row in Dynamo D B.' },
    { cap: 'Eight Lambda functions do the work.' },
    { cap: 'Two alarms are red. That was our hundred-claim test.' },
    { cap: 'And Amplify has the site live.' },
  ] },
  { id: 'features', chapter: 'Under the hood', lead: 0.5, tail: 1.6, lines: [
    { cap: 'Here’s the engineering underneath, marked by what’s really live.' },
    { cap: 'Green is running on AWS today. Blue, we’ve only run on our own computer.', say: "Green is running on A W S today. Blue, we've only run on our own computer." },
    { cap: 'Orange is built into the code.' },
    { cap: 'And grey is simulated, like the WhatsApp and phone lines.', say: 'And grey is simulated, like the Whats App and phone lines.' },
  ] },
  { id: 'close', lead: 0.4, tail: 2.2, lines: [
    { cap: 'Tonight, this plan gets a blanket to forty-five people, and shows us who’s still waiting.' },
    { cap: 'WarmRoute. Every blanket counts.', say: 'Warm Route. Every blanket counts.' },
  ] },
];
/** A clip with a scene's name replaces that scene's picture; the voice, captions and music stay. */
export const clipOf = (id) => join(import.meta.dirname, 'clips', `${id}.mp4`);
export const SCENES = ALL.filter((s) => !s.optional || existsSync(clipOf(s.id)));
/** Figures the app showed when the film was made; the recorder stops if the app shows anything else. */
export const FACTS = { km: '71', alone: '213', resources: '149' };
export const GAP = 0.24;
export const FPS = 30;
