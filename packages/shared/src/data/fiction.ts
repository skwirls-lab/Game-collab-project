/** Names and colours of the world. Display only: nothing in the simulation reads these. */
export const WORLD = {
  name: 'The Shattered Coast',
  city: 'Brightwater',
  resource: 'Lumen',
  arena: 'Beacon Yard',
  title: 'Shattered Coast',
  blurb: 'When the moon cracked, glowing shards of Lumen rained on the harbour city of Brightwater. Two crews race to claim the biggest shard-fall yet.',
} as const;

export interface TeamInfo {
  name: string;
  motto: string;
  color: string;
  accent: string;
}

/** Index 0 is team A, index 1 is team B. */
export const TEAMS: readonly [TeamInfo, TeamInfo] = [
  { name: 'Tidewardens', motto: 'Lumen in common trust', color: '#2F6BFF', accent: '#5CE1FF' },
  { name: 'Emberjacks', motto: 'Lumen to whoever hauls it out', color: '#E5352B', accent: '#FF9A3C' },
];
