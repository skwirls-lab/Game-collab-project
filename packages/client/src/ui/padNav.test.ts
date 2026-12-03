import { describe, expect, it } from 'vitest';
import { pickInDirection } from './padNav';

// A 3x2 grid of cards with a button above the right-hand column.
const grid = [
  { x: 100, y: 200 }, { x: 300, y: 200 }, { x: 500, y: 200 },
  { x: 100, y: 400 }, { x: 300, y: 400 }, { x: 500, y: 400 },
  { x: 520, y: 60 },
];
const RIGHT = { x: 1, y: 0 };
const LEFT = { x: -1, y: 0 };
const UP = { x: 0, y: -1 };
const DOWN = { x: 0, y: 1 };

describe('menu focus by direction', () => {
  it('moves along rows and columns to the nearest item', () => {
    expect(pickInDirection(grid[0]!, grid, RIGHT)).toBe(1);
    expect(pickInDirection(grid[1]!, grid, RIGHT)).toBe(2);
    expect(pickInDirection(grid[1]!, grid, LEFT)).toBe(0);
    expect(pickInDirection(grid[1]!, grid, DOWN)).toBe(4);
    expect(pickInDirection(grid[4]!, grid, UP)).toBe(1);
  });
  it('reaches an item that is not exactly in line', () => {
    expect(pickInDirection(grid[2]!, grid, UP)).toBe(6);
    expect(pickInDirection(grid[6]!, grid, DOWN)).toBe(2);
  });
  it('stays put at an edge', () => {
    expect(pickInDirection(grid[0]!, grid, LEFT)).toBe(-1);
    expect(pickInDirection(grid[3]!, grid, DOWN)).toBe(-1);
    expect(pickInDirection(grid[0]!, [], RIGHT)).toBe(-1);
  });
});
