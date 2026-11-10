import { constants, lstatSync, realpathSync } from "node:fs";
import { lstat, open, readdir, unlink } from "node:fs/promises";
import path from "node:path";

const maximum = 5 * 1024 * 1024 + 28;
export class LocalDocumentFiles {
  readonly directory: string;
  constructor(directory: string) {
    if (process.env.NODE_ENV === "production")
      throw new Error("Local document files are forbidden in production");
    const stat = lstatSync(directory);
    if (
      !path.isAbsolute(directory) ||
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0
    )
      throw new Error("An owned, private local document directory is required");
    this.directory = realpathSync(directory);
  }
  private filename(id: string) {
    if (!/^[a-f0-9]{32}$/.test(id))
      throw new Error("Invalid local document identifier");
    return path.join(this.directory, id + ".encrypted");
  }
  private async names() {
    return (await readdir(this.directory)).filter((name) =>
      /^[a-f0-9]{32}\.encrypted$/.test(name),
    );
  }
  private async openDocument(id: string) {
    const handle = await open(
      this.filename(id),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    ).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!handle) return undefined;
    try {
      const stat = await handle.stat();
      if (
        !stat.isFile() ||
        stat.uid !== process.getuid?.() ||
        (stat.mode & 0o077) !== 0 ||
        stat.size <= 28 ||
        stat.size > maximum
      )
        throw new Error("Invalid private local document file");
      return handle;
    } catch (error) {
      await handle.close();
      throw error;
    }
  }
  async has(id: string) {
    const handle = await this.openDocument(id).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ELOOP") return undefined;
        throw error;
      },
    );
    if (!handle) return false;
    await handle.close();
    return true;
  }
  async read(id: string) {
    const handle = await this.openDocument(id);
    if (!handle) return undefined;
    try {
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  }
  async write(id: string, ciphertext: Buffer) {
    if (ciphertext.length <= 28 || ciphertext.length > maximum)
      throw new Error("Invalid local document payload size");
    const handle = await open(
      this.filename(id),
      constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_EXCL |
        constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await handle.writeFile(ciphertext);
      await handle.sync();
    } catch (error) {
      await this.remove(id);
      throw error;
    } finally {
      await handle.close();
    }
  }
  async remove(id: string) {
    await unlink(this.filename(id)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
  async usage() {
    let bytes = 0;
    for (const name of await this.names()) {
      const stat = await lstat(path.join(this.directory, name)).catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return undefined;
          throw error;
        },
      );
      if (stat) bytes += stat.size;
    }
    return bytes;
  }
  async purge(retained: ReadonlySet<string>) {
    for (const name of await this.names()) {
      const id = name.slice(0, 32);
      if (!retained.has(id)) await this.remove(id);
    }
  }
}
