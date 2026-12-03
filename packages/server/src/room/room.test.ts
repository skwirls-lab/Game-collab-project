import { beforeAll, describe, expect, it } from 'vitest';
import {
  Msg, createEnv, decodeServerMsg, encodeHello, encodeInput, encodePing, initPhysics, quantizeInput, testArena,
  type InputCmd, type ServerMsg, type SimEnv, type SnapshotMsg,
} from '@game/shared';
import { RoomManager } from './manager';
import { Room, type Transport } from './room';

let env: SimEnv;
beforeAll(async () => {
  await initPhysics();
  env = createEnv(testArena);
});

class FakeTransport implements Transport {
  sent: ServerMsg[] = [];
  closed: string | null = null;
  send(data: Uint8Array): void {
    this.sent.push(decodeServerMsg(data));
  }
  close(reason?: string): void {
    this.closed = reason ?? '';
  }
  snapshots(): SnapshotMsg[] {
    return this.sent.filter((m): m is SnapshotMsg => m.type === Msg.Snapshot);
  }
}

const makeRoom = (): { room: Room; clock: { t: number } } => {
  const clock = { t: 0 };
  let tok = 1;
  return { room: new Room({ code: 'TEST', env, now: () => clock.t, randomToken: () => tok++ }), clock };
};
const fwd = (tick: number, over: Partial<InputCmd> = {}): InputCmd =>
  quantizeInput({ tick, moveX: 0, moveZ: 1, yaw: -Math.PI / 2, pitch: 0, buttons: 0, viewTick: tick - 8, ...over });

describe('room', () => {
  it('welcomes players, balances teams and rejects the seventh', () => {
    const { room } = makeRoom();
    const teams: number[] = [];
    for (let i = 0; i < 6; i++) {
      const t = new FakeTransport();
      const conn = room.join(t, `p${i}`)!;
      expect(conn.playerId).toBe(i);
      expect(t.sent[0]).toMatchObject({ type: Msg.Welcome, playerId: i, room: 'TEST', mapId: 'test-arena' });
      teams.push(room.world.players.find((p) => p.id === i)!.team);
    }
    expect(teams.filter((t) => t === 0).length).toBe(3);
    expect(room.join(new FakeTransport(), 'extra')).toBeNull();
  });

  it('applies each input on its own tick and sends snapshots every second tick', () => {
    const { room } = makeRoom();
    const t = new FakeTransport();
    const conn = room.join(t, 'a')!;
    for (let tick = 1; tick <= 60; tick++) {
      room.handleMessage(conn, encodeInput([fwd(tick)], 0));
      room.step();
    }
    const snaps = t.snapshots();
    expect(snaps.length).toBe(30);
    expect(snaps.map((s) => s.tick)).toEqual(Array.from({ length: 30 }, (_, i) => (i + 1) * 2));
    const self = snaps[snaps.length - 1]!.self!;
    expect(self.pos.x).toBeGreaterThan(-20 + 4);
    expect(conn.stats.missing).toBe(0);
    expect(snaps[5]!.inputMargin).toBe(1);
  });

  it('repeats the last input when one is missing, then stops after a short while', () => {
    const { room } = makeRoom();
    const t = new FakeTransport();
    const conn = room.join(t, 'a')!;
    for (let tick = 1; tick <= 20; tick++) {
      room.handleMessage(conn, encodeInput([fwd(tick)], 0));
      room.step();
    }
    const p = room.world.players[0]!;
    const x20 = p.pos.x;
    for (let i = 0; i < 6; i++) room.step(); // starved: keeps running
    expect(p.pos.x).toBeGreaterThan(x20 + 0.4);
    expect(conn.stats.missing).toBe(6);
    for (let i = 0; i < 60; i++) room.step(); // long outage: comes to a stop
    expect(Math.hypot(p.vel.x, p.vel.z)).toBe(0);
  });

  it('recovers lost packets from the redundant inputs in the next one', () => {
    const { room } = makeRoom();
    const conn = room.join(new FakeTransport(), 'a')!;
    // The client runs three ticks ahead of the server, so a packet sent at server tick s carries tick s+3.
    for (let s = 0; s < 60; s++) {
      const t = s + 3;
      const packet = [fwd(t), fwd(t - 1), fwd(t - 2), fwd(t - 3)].filter((c) => c.tick >= 1);
      if (s % 3 !== 1) room.handleMessage(conn, encodeInput(packet, 0)); // every third packet is lost
      room.step();
    }
    expect(conn.stats.missing).toBeLessThanOrEqual(3); // only the first ticks, before any input could arrive
  });

  it('ignores inputs for past ticks and far-future ticks', () => {
    const { room } = makeRoom();
    const conn = room.join(new FakeTransport(), 'a')!;
    for (let i = 0; i < 10; i++) room.step();
    room.handleMessage(conn, encodeInput([fwd(5)], 0));
    expect(conn.stats.late).toBe(1);
    room.handleMessage(conn, encodeInput([fwd(500)], 0));
    expect(conn.stats.received).toBe(0);
  });

  it('answers pings with the fractional server tick', () => {
    const { room, clock } = makeRoom();
    const t = new FakeTransport();
    const conn = room.join(t, 'a')!;
    room.step();
    clock.t += 8;
    room.handleMessage(conn, encodePing(123));
    const pong = t.sent.find((m) => m.type === Msg.Pong)!;
    expect(pong).toMatchObject({ clientTime: 123 });
    expect((pong as any).serverTick).toBeCloseTo(1.48, 2);
  });

  it('drops a connection that sends garbage or floods', () => {
    const { room } = makeRoom();
    const t = new FakeTransport();
    const conn = room.join(t, 'a')!;
    room.handleMessage(conn, new Uint8Array([3, 1, 2]));
    expect(t.closed).toBe('malformed message');
    expect(room.world.players.length).toBe(0);

    const t2 = new FakeTransport();
    const c2 = room.join(t2, 'b')!;
    for (let i = 0; i < 500; i++) room.handleMessage(c2, encodePing(i));
    expect(t2.closed).toBe('message flood');
  });
});

describe('room: connections that are no longer the seat\'s', () => {
  it('ignores a connection that has left, even when someone else now has its seat', () => {
    const { room } = makeRoom();
    const stale = room.join(new FakeTransport(), 'a')!;
    room.leave(stale);
    const t = new FakeTransport();
    const fresh = room.join(t, 'b')!;
    expect(fresh.playerId).toBe(stale.playerId);
    const staleTransport = stale.transport as FakeTransport;
    const sentBefore = staleTransport.sent.length;
    room.handleMessage(stale, encodePing(1));
    room.handleMessage(stale, encodeInput([fwd(2)], 0));
    room.handleMessage(stale, new Uint8Array([99])); // not even its garbage is read
    expect(staleTransport.sent.length).toBe(sentBefore);
    expect(staleTransport.closed).toBeNull();
    expect(stale.stats.received).toBe(0);
    expect(room.conns.get(fresh.playerId)).toBe(fresh);
    expect(t.closed).toBeNull();
  });

  it('gives the seat to a newer connection that presents its token, and closes the older one', () => {
    const { room } = makeRoom();
    const t1 = new FakeTransport();
    const first = room.join(t1, 'a')!;
    const other = room.join(new FakeTransport(), 'b')!;
    const t2 = new FakeTransport();
    const second = room.join(t2, 'a', '', first.token)!;
    expect(second.playerId).toBe(first.playerId);
    expect(second.token).toBe(first.token);
    expect(t1.closed).toBe('replaced by a newer connection');
    expect(first.closed).toBe(true);
    expect(room.conns.get(first.playerId)).toBe(second);
    expect(room.conns.size).toBe(2);
    expect(room.world.players.length).toBe(2);
    // The socket's own close arriving afterwards must not unseat the new connection.
    room.leave(first);
    expect(room.conns.get(first.playerId)).toBe(second);
    // A token nobody holds is just a new player.
    const third = room.join(new FakeTransport(), 'c', '', 0xdeadbeef)!;
    expect([first.playerId, other.playerId]).not.toContain(third.playerId);
  });

  it('close tells every client why and takes nobody afterwards', () => {
    const { room } = makeRoom();
    const ts = [new FakeTransport(), new FakeTransport()];
    const conns = ts.map((t, i) => room.join(t, `p${i}`)!);
    room.close('server restarting');
    for (const t of ts) {
      expect(t.sent[t.sent.length - 1]).toMatchObject({ type: Msg.Reject, reason: 'server restarting' });
      expect(t.closed).toBe('server restarting');
    }
    expect(room.conns.size).toBe(0);
    expect(room.isEmpty).toBe(true);
    expect(room.join(new FakeTransport(), 'late')).toBeNull();
    expect(room.join(new FakeTransport(), 'back', '', conns[0]!.token)).toBeNull();
    const sent = ts[0]!.sent.length;
    room.handleMessage(conns[0]!, encodePing(1));
    expect(ts[0]!.sent.length).toBe(sent);
  });
});

describe('room manager', () => {
  const manager = (): RoomManager => {
    let r = 0.1;
    return new RoomManager({ defaultMode: 'free', now: () => 0, random: () => (r = (r * 7.13 + 0.31) % 1) });
  };

  it('creates a room on an empty code and joins by code', () => {
    const m = manager();
    const a = new FakeTransport();
    m.connect(a).onMessage(encodeHello({ name: 'a', room: '', token: 0 }));
    const welcome = a.sent[0] as any;
    expect(welcome.type).toBe(Msg.Welcome);
    expect(welcome.room).toMatch(/^[A-Z]{4}$/);
    const b = new FakeTransport();
    m.connect(b).onMessage(encodeHello({ name: 'b', room: welcome.room.toLowerCase(), token: 0 }));
    expect((b.sent[0] as any).playerId).toBe(1);
    expect(m.rooms.size).toBe(1);
  });

  it('rejects bad hellos and removes empty rooms', () => {
    const m = manager();
    const bad = new FakeTransport();
    m.connect(bad).onMessage(encodePing(1));
    expect(bad.sent[0]).toMatchObject({ type: Msg.Reject });
    expect(bad.closed).not.toBeNull();
    const badCode = new FakeTransport();
    m.connect(badCode).onMessage(encodeHello({ name: 'a', room: 'no!', token: 0 }));
    expect(badCode.sent[0]).toMatchObject({ type: Msg.Reject, reason: 'bad room code' });

    const a = new FakeTransport();
    const h = m.connect(a);
    h.onMessage(encodeHello({ name: 'a', room: 'ABCD', token: 0 }));
    expect(m.rooms.has('ABCD')).toBe(true);
    h.onClose();
    expect(m.rooms.size).toBe(0);
  });

  it('reads nothing more from a connection it has rejected', () => {
    const m = manager();
    const t = new FakeTransport();
    const h = m.connect(t);
    h.onMessage(encodePing(1));
    expect(t.closed).toBe('expected hello');
    // A Hello already on its way when the rejection was sent must not seat a closed connection.
    h.onMessage(encodeHello({ name: 'a', room: 'ABCD', token: 0 }));
    expect(t.sent).toHaveLength(1);
    expect(m.rooms.size).toBe(0);
  });

  it('shutdown rejects everyone with the reason, including sockets that have not said hello, and stays shut', () => {
    const m = manager();
    const a = new FakeTransport();
    m.connect(a).onMessage(encodeHello({ name: 'a', room: 'ABCD', token: 0 }));
    const b = new FakeTransport();
    m.connect(b).onMessage(encodeHello({ name: 'b', room: 'WXYZ', token: 0 }));
    const silent = new FakeTransport();
    const silentHandlers = m.connect(silent);
    const gone = new FakeTransport();
    m.connect(gone).onClose(); // closed before the shutdown: nothing is sent to it

    m.shutdown();
    for (const t of [a, b, silent]) {
      expect(t.sent[t.sent.length - 1]).toMatchObject({ type: Msg.Reject, reason: 'server restarting' });
      expect(t.closed).toBe('server restarting');
    }
    expect(gone.sent).toHaveLength(0);
    expect(m.rooms.size).toBe(0);
    silentHandlers.onMessage(encodeHello({ name: 's', room: 'ABCD', token: 0 }));
    expect(silent.sent).toHaveLength(1);
    const late = new FakeTransport();
    m.connect(late).onMessage(encodeHello({ name: 'l', room: 'ABCD', token: 0 }));
    expect(late.sent).toEqual([expect.objectContaining({ type: Msg.Reject, reason: 'server restarting' })]);
    expect(late.closed).toBe('server restarting');
    expect(m.rooms.size).toBe(0);
  });
});
