// Parties heading for you are named the same way everywhere (client/src/incoming.ts).
import { describe, expect, it } from 'vitest';
import { incomingAlert, incomingBanner, incomingHeadline, incomingName, incomingTab } from '../src/incoming';

const msg = { from: 'Rosa', colony: 'Home', pact: null };

describe('incoming parties', () => {
  it('names them, a scouted swarm by its size and a pact partner as harmless', () => {
    expect(incomingName({ type: 'raid' })).toBe('Raid');
    expect(incomingName({ type: 'raid', pact: 'truce' })).toBe('Raid (turns back)');
    expect(incomingName({ type: 'scout', pact: 'ally' })).toBe('Visiting scouts');
    expect(incomingName({ type: 'transport', pact: 'ally' })).toBe('Delivery');
    expect(incomingName({ type: 'swarm', scouted: true, sizeName: 'War column' })).toBe('Army ant swarm: war column');
  });

  it('pops up only for what matters', () => {
    expect(incomingAlert({ ...msg, missionType: 'raid' })).toBe('Raid incoming from Rosa!');
    expect(incomingAlert({ ...msg, missionType: 'swarm' })).toBe('An army ant swarm is heading for Home!');
    expect(incomingAlert({ ...msg, missionType: 'scout' })).toBe('Enemy scouts heading for Home');
    expect(incomingAlert({ ...msg, missionType: 'scout', pact: 'truce' })).toBe("Rosa's scouts are visiting Home (truce)");
    expect(incomingAlert({ ...msg, missionType: 'raid', pact: 'truce' })).toBeNull();
    expect(incomingAlert({ ...msg, missionType: 'transport' })).toBeNull();
  });

  it('puts a raid before scouts in the tab title', () => {
    expect(incomingTab([])).toBeUndefined();
    expect(incomingTab([{ type: 'scout' }])).toBe('Scouts incoming');
    expect(incomingTab([{ type: 'scout' }, { type: 'swarm' }])).toBe('Raid incoming!');
  });

  it('heads the Activity line and the yard banner', () => {
    expect(incomingHeadline({ type: 'claim', wild: true })).toBe('Wild ants coming');
    expect(incomingHeadline({ type: 'claim', wild: false })).toBe('Raid incoming');
    expect(incomingBanner({ type: 'swarm' })).toBe('Army ants coming');
  });
});
