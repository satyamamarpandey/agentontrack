/** Settings is where this computer is given folders and linked to a phone, which can then create the first project, so it opens without one. */
export const opensWithoutProject = (screen: string): boolean => ['Home', 'Projects', 'Settings'].includes(screen);
