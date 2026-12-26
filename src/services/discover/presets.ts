// One-tap searches for students: the roles, plus "internship, remote, posted in the last week".
import type { SearchProfile, UserSettings } from '../../db';

export interface SearchPreset {
  label: string;
  chosenRoles: string[]; // typed into the job sites' search boxes, and named in messages
  targetRoles: string[]; // words a job title must contain
}

export const PRESETS: SearchPreset[] = [
  {
    label: 'AI / ML',
    chosenRoles: ['AI Intern', 'Machine Learning Intern', 'Generative AI Intern'],
    targetRoles: ['ai', 'ml', 'artificial intelligence', 'machine learning', 'deep learning', 'generative ai', 'genai', 'gen ai', 'llm', 'nlp', 'computer vision'],
  },
  {
    label: 'Web development',
    chosenRoles: ['Web Development Intern', 'Full Stack Intern', 'Frontend Intern'],
    targetRoles: ['web', 'frontend', 'front end', 'front-end', 'backend', 'back end', 'back-end', 'full stack', 'full-stack', 'fullstack', 'react', 'node', 'mern'],
  },
  { label: 'Data', chosenRoles: ['Data Science Intern', 'Data Analyst Intern', 'Data Engineering Intern'], targetRoles: ['data', 'analytics', 'business intelligence'] },
  { label: 'Marketing', chosenRoles: ['Marketing Intern', 'Social Media Intern', 'Content Intern'], targetRoles: ['marketing', 'social media', 'content', 'growth', 'seo'] },
];

/** The settings a preset changes; the city, pay and everything else stay as they were. */
export function presetPatch(preset: SearchPreset, current: SearchProfile): Pick<UserSettings, 'chosenRoles' | 'targetRoles' | 'search'> {
  return {
    chosenRoles: preset.chosenRoles,
    targetRoles: preset.targetRoles,
    // India-wide with remote only, not "worldwide": most remote internships abroad need a local work permit.
    search: { ...current, jobType: 'internship', scope: 'india', workModes: ['remote'], experience: 'fresher', postedWithinDays: 7 },
  };
}
