import fs from "node:fs";
import path from "node:path";

/**
 * The Linux user and home folder of each STDIO server, where servers are
 * isolated by giving each one a user of its own (see process-isolation.ts).
 *
 * The folder of a server holds its npm and uv caches: nothing installed for
 * one server can be changed by another. An index keeps the user of a server
 * from one start to the next, since it owns these files.
 */

export const SERVER_HOMES = "/var/lib/metamcp/servers";

/** The users the Docker image creates (mcp-20000...). */
export const FIRST_SERVER_USER = 20_000;
export const SERVER_USER_COUNT = 1_000;

const INDEX = "index.json";

export interface ServerUser {
  uid: number;
  home: string;
}

interface Index {
  /** The last user given: they are all used before one is given again. */
  last: number;
  users: Record<string, number>;
}

export class ServerUsers {
  private index?: Index;

  constructor(
    private readonly options: {
      directory: string;
      first?: number;
      count?: number;
      /** Gives a folder to a user. */
      chown?: (file: string, uid: number) => void;
    },
  ) {}

  private get first(): number {
    return this.options.first ?? FIRST_SERVER_USER;
  }

  private get count(): number {
    return this.options.count ?? SERVER_USER_COUNT;
  }

  private homeOf(uid: number): string {
    return path.join(this.options.directory, String(uid));
  }

  /** The user of a server, with its folder; the same one at every start. */
  userOf(owner: string): ServerUser {
    const index = this.load();
    const uid = index.users[owner] ?? this.allocate(index, owner);
    const home = this.homeOf(uid);
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    if (fs.lstatSync(home).uid !== uid) {
      const chown =
        this.options.chown ?? ((file, id) => fs.chownSync(file, id, id));
      chown(home, uid);
    }
    return { uid, home };
  }

  /**
   * Forgets the servers that are not in `owners`. `clear` empties a folder;
   * the user is only given again once it did.
   */
  async retain(
    owners: ReadonlySet<string>,
    clear: (user: ServerUser) => Promise<void>,
  ): Promise<void> {
    const index = this.load();
    const kept = new Set(
      Object.entries(index.users)
        .filter(([owner]) => owners.has(owner))
        .map(([, uid]) => uid),
    );
    const leftOver = new Set([
      ...Object.values(index.users),
      ...this.existingHomes(),
    ]);
    for (const uid of leftOver) {
      if (kept.has(uid)) continue;
      const home = this.homeOf(uid);
      if (fs.existsSync(home)) {
        await clear({ uid, home });
        fs.rmdirSync(home);
      }
      for (const [owner, id] of Object.entries(index.users)) {
        if (id === uid) delete index.users[owner];
      }
      this.save(index);
    }
  }

  private allocate(index: Index, owner: string): number {
    // A folder the index does not know belonged to another server
    const taken = new Set([
      ...Object.values(index.users),
      ...this.existingHomes(),
    ]);
    for (let step = 1; step <= this.count; step++) {
      const uid = this.first + ((index.last - this.first + step) % this.count);
      if (taken.has(uid)) continue;
      index.last = uid;
      index.users[owner] = uid;
      this.save(index);
      return uid;
    }
    throw new Error(
      `Every user MetaMCP can give to a STDIO server is taken (${this.count}). Restarting MetaMCP frees those of deleted servers.`,
    );
  }

  private isServerUser(uid: unknown): uid is number {
    return (
      Number.isInteger(uid) &&
      (uid as number) >= this.first &&
      (uid as number) < this.first + this.count
    );
  }

  private existingHomes(): number[] {
    return fs
      .readdirSync(this.options.directory)
      .filter((name) => /^\d+$/.test(name))
      .map(Number)
      .filter((uid) => this.isServerUser(uid));
  }

  private load(): Index {
    if (this.index) return this.index;
    const index: Index = { last: this.first + this.count - 1, users: {} };
    try {
      const stored = JSON.parse(
        fs.readFileSync(path.join(this.options.directory, INDEX), "utf8"),
      ) as Partial<Index> | null;
      for (const [owner, uid] of Object.entries(stored?.users ?? {})) {
        if (this.isServerUser(uid)) index.users[owner] = uid;
      }
      if (this.isServerUser(stored?.last)) index.last = stored.last;
    } catch {
      // First start, or a damaged file: the folders it leaves are not reused
    }
    this.index = index;
    return index;
  }

  private save(index: Index): void {
    const file = path.join(this.options.directory, INDEX);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(index), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }
}
