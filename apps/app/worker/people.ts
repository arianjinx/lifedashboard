export interface Person {
  email: string;
  name: string;
}

export interface Viewer {
  email: string;
  family: string | null;
  others: readonly Person[];
}

const FAMILIES: Record<string, readonly Person[]> = {
  home: [
    { email: "sam@example.com", name: "Sam" },
    { email: "alex@example.com", name: "Alex" },
  ],
};

export const OWNERS = Object.values(FAMILIES)
  .flat()
  .map(({ email }) => email);

export function viewerOf(email: string): Viewer {
  for (const [family, people] of Object.entries(FAMILIES)) {
    if (people.some((person) => person.email === email)) {
      return {
        email,
        family,
        others: people.filter((person) => person.email !== email),
      };
    }
  }
  return { email, family: null, others: [] };
}
