// The battle line on the "While you were away" card counts this player's result and their own dead (client/src/away.ts).
import { describe, expect, it } from 'vitest';
import { toAway } from '../src/away';

const battle = (data: object) => toAway({ id: 1, type: 'battle', title: 't', data });
const sides = {
  attacker: { lost: { worker: 3, minor_soldier: 7 } },
  defender: { lost: { worker: 20 }, allies: [{ lost: { minor_soldier: 1 } }, { lost: { minor_soldier: 4 } }] },
};

describe('toAway', () => {
  it('reads a raid from each side', () => {
    expect(battle({ ...sides, winner: 'attacker', perspective: 'attacker' })).toMatchObject({ outcome: 'won', antsLost: 10 });
    expect(battle({ ...sides, winner: 'attacker', perspective: 'defender' })).toMatchObject({ outcome: 'lost', antsLost: 20 });
    expect(battle({ ...sides, winner: 'draw', perspective: 'defender' })).toMatchObject({ outcome: 'drew' });
  });

  it('counts only your own soldiers when you helped an ally', () => {
    expect(battle({ ...sides, winner: 'defender', perspective: 'ally', allyIndex: 1 })).toMatchObject({ outcome: 'won', antsLost: 4 });
  });

  it('counts only your own army in a joint raid', () => {
    const joint = { members: [{ lost: { minor_soldier: 6 } }, { lost: { worker: 2, minor_soldier: 2 } }] };
    expect(battle({ ...sides, winner: 'attacker', perspective: 'attacker', joint, jointIndex: 1 })).toMatchObject({ outcome: 'won', antsLost: 4 });
  });

  it('falling back is a loss, and a raid that turned back has no result', () => {
    expect(battle({ ...sides, winner: 'defender', retreatedAfterRound: 2, perspective: 'attacker' }).outcome).toBe('lost');
    expect(battle({ turnedBack: true }).outcome).toBeUndefined();
  });
});
