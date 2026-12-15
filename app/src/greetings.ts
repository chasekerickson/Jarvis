// Jarvis's opening lines, picked by time of day. Original phrases, never the same twice in a row.
// To add your own, put another line in the right list.

const MORNING = [
  "Good morning, sir. What's on the schedule today?",
  'Good morning, sir. I trust you slept well. Where shall we begin?',
  'Morning, sir. All systems are up. The coffee, I am afraid, remains your department.',
  'Good morning, sir. Ready when you are.',
  'Rise and shine, sir. What are we tackling first?',
];

const AFTERNOON = [
  "Good afternoon, sir. What's on the schedule today?",
  'Good afternoon, sir. How may I be of use?',
  'Afternoon, sir. All systems are running smoothly.',
  'Good afternoon, sir. What are we working on?',
  'Welcome back, sir. Shall we carry on?',
];

const EVENING = [
  "Good evening, sir. What's on the schedule today?",
  'Good evening, sir. How was the day?',
  'Evening, sir. All systems online and at your service.',
  'Good evening, sir. What can I do for you?',
  'Welcome back, sir. I kept the lights on for you.',
];

const LATE = [
  "Working late, sir? I'm at your service.",
  'Burning the midnight oil, sir? What do you need?',
  'Still up, sir? How may I help?',
  'Good evening, sir. Or should I say good morning?',
  'The night shift, sir. What are we up to?',
];

const LAST_STORAGE = 'jarvis.lastGreeting';

export function pickGreeting(now = new Date(), remindersWaiting = 0): string {
  const hour = now.getHours();
  const list = hour >= 5 && hour < 12 ? MORNING : hour >= 12 && hour < 17 ? AFTERNOON : hour >= 17 && hour < 22 ? EVENING : LATE;
  const last = localStorage.getItem(LAST_STORAGE);
  const choices = list.filter(line => line !== last);
  const line = choices[Math.floor(Math.random() * choices.length)] ?? list[0];
  localStorage.setItem(LAST_STORAGE, line);
  if (remindersWaiting === 1) return `${line} You have a reminder waiting.`;
  if (remindersWaiting > 1) return `${line} You have ${remindersWaiting} reminders waiting.`;
  return line;
}
