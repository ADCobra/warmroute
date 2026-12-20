import { existsSync } from 'node:fs';
import { join } from 'node:path';

/*
 * The film, scene by scene. `cap` is the caption; `say` is only needed where the voice should read it differently.
 * Change a line here and run `node video/make.mjs`: voice, captions and picture all follow the new length.
 */
const ALL = [
  { id: 'cold', lead: 1.2, tail: 0.5, lines: [
    { cap: 'It’s a winter night in Ranchi.' },
    { cap: 'Three shelters. Seventy-seven people. Only forty-five blankets.' },
    { cap: 'Two volunteers drive to the same pickup, while another bag waits.' },
    { cap: 'And nobody can see which shelter is furthest behind.' },
  ] },
  { id: 'title', lead: 0.5, tail: 0.6, lines: [
    { cap: 'This is WarmRoute.', say: 'This is Warm Route.' },
    { cap: 'It decides where every blanket goes, fairly, and plans again in seconds when the night changes.' },
  ] },
  { id: 'fair', chapter: 'A fair plan', lead: 0.6, tail: 1.8, lines: [
    { cap: 'Each column is a shelter. The height is what people need tonight. The colour is what’s on the way.' },
    { cap: 'The worst-off shelter comes first. Children, older people, and people sleeping outdoors break the ties.' },
    { cap: 'And every decision comes with a reason.' },
  ] },
  { id: 'race', chapter: 'No double claims', lead: 0.5, tail: 0.7, lines: [
    { cap: 'Now, the hard part. Riya and Aman tap Claim on the same bundle, at the same moment.' },
    { cap: 'Exactly one wins. The other is told at once, and offered the next bundle.' },
    { cap: 'Then we fired a hundred claims together.' },
    { cap: 'One success. Ninety-nine rejections.' },
  ] },
  { id: 'gift', chapter: 'The night changes', lead: 0.6, tail: 1.2, lines: [
    { cap: 'Another group drops twenty blankets at Station Road.' },
    { cap: 'WarmRoute moves only what has to move. Everyone else keeps their directions.', say: 'Warm Route moves only what has to move. Everyone else keeps their directions.' },
  ] },
  { id: 'snap', chapter: 'The night changes', lead: 0.5, tail: 0.6, lines: [
    { cap: 'Then the temperature falls to three degrees.' },
    { cap: 'Below five, everyone needs two of each item.' },
    { cap: 'Need doubles, the plan is checked again, and shelters that run low raise an alert.' },
  ] },
  { id: 'checkin', chapter: 'Made for the people who use it', lead: 0.7, tail: 1.2, lines: [
    { cap: 'A caretaker sends one line in Hinglish.' },
    { cap: 'WarmRoute reads the numbers, a person confirms, and the plan updates.', say: 'Warm Route reads the numbers, a person confirms, and the plan updates.' },
    { cap: 'And the whole app speaks Hindi.' },
  ] },
  { id: 'ask', chapter: 'Ask, then decide', lead: 0.8, tail: 1.6, lines: [
    { cap: 'Just ask, and it answers from tonight’s live numbers.' },
    { cap: 'It drafts the night’s plan too, in two languages. But a person always approves it.' },
  ] },
  { id: 'offline', chapter: 'Works without signal', lead: 0.6, tail: 1.2, lines: [
    { cap: 'No signal? Keep going.' },
    { cap: 'Every tap is saved on the phone, and sent in order when the network is back.' },
  ] },
  { id: 'routes', chapter: 'Fewer kilometres', lead: 0.6, tail: 1.2, lines: [
    { cap: 'One trip covers many stops: about {km} kilometres, instead of {alone}.' },
    { cap: 'And you can rewind the night, to any moment.' },
  ] },
  { id: 'aws', chapter: 'Built on AWS', lead: 0.7, tail: 0.6, lines: [
    { cap: 'Here’s how it’s built on AWS.', say: "Here's how it's built, on A W S." },
    { cap: 'Amplify hosts the app. API Gateway calls Lambda, which runs the planning engine.', say: 'Amplify hosts the app. A P I Gateway calls Lambda, which runs the planning engine.' },
    { cap: 'DynamoDB keeps one item per bundle, and a conditional write lets only one claim through.', say: 'Dynamo D B keeps one item per bundle, and a conditional write lets only one claim through.' },
    { cap: 'Its stream wakes the optimiser, and updates every phone live.' },
    { cap: 'EventBridge checks the forecast before nightfall.', say: 'Event Bridge checks the forecast before nightfall.' },
    { cap: 'Claude, on Amazon Bedrock, reads check-ins and drafts the plan.' },
    { cap: 'SNS sends the alerts. Location Service finds the roads.', say: 'S N S sends the alerts. Location Service finds the roads.' },
    { cap: 'And CloudWatch and X-Ray watch everything.', say: 'And Cloud Watch, and X-Ray, watch everything.' },
  ] },
  // Only used when video/clips/live.mp4 exists: about 7 seconds of the AWS console, recorded after the deploy.
  { id: 'live', optional: true, chapter: 'Live on AWS', lead: 0.6, tail: 0.6, lines: [
    { cap: 'And here it is, live. The claim in DynamoDB, the forecast schedule, and the alarms.', say: 'And here it is, live. The claim in Dynamo D B, the forecast schedule, and the alarms.' },
  ] },
  { id: 'proof', chapter: 'Checked, not hoped', lead: 0.6, tail: 1.2, lines: [
    { cap: 'This one condition stops double claims.' },
    { cap: 'A model checker tries every possible order of three phones racing.' },
    { cap: 'Take the condition away, and it finds the double claim.' },
  ] },
  { id: 'close', lead: 0.5, tail: 2.6, lines: [
    { cap: 'Tonight, forty-five people get a blanket, and we know exactly who still needs one.' },
    { cap: 'WarmRoute. When relief is scarce, every blanket counts.', say: 'Warm Route. When relief is scarce, every blanket counts.' },
  ] },
];
/** A clip with a scene's name replaces that scene's picture; the voice, captions and music stay. */
export const clipOf = (id) => join(import.meta.dirname, 'clips', `${id}.mp4`);
export const SCENES = ALL.filter((s) => !s.optional || existsSync(clipOf(s.id)));
/** Figures the app showed when the film was made; the recorder stops if the app shows anything else. */
export const FACTS = { km: '37', alone: '125', resources: '82' };
export const GAP = 0.28;
export const FPS = 30;
