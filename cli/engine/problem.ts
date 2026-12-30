/** Something the caller can put right. The command line adds the slide number and prints it (see cli/lib/errors.mjs). */
export class Problem extends Error {
  op?: number;
  operation?: string;
  slide?: string;
  el?: string;
  constructor(readonly code: string, message: string, readonly fix: string) { super(message); }
}
