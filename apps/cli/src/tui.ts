import type { Context } from '@deepseek-ai/cordis';
import {
  getOverview,
  type ScrewllumOverview,
} from '@screwllum/host';

export interface TuiOptions {
  version: string;
  ctx: Context;
}

function statusLine(ok: boolean): string {
  return ok ? 'ok' : 'missing';
}

export function formatOverview(overview: ScrewllumOverview, version: string): string {
  const lines: string[] = [];
  lines.push(`Screwllum ${version} — TUI shell (M3)`);
  lines.push('------------------------------------------------------------');
  lines.push(
    `Services: store=${statusLine(overview.services.screwStore)}  ` +
      `budget=${statusLine(overview.services.screwBudget)}  ` +
      `engagement=${statusLine(overview.services.screwEngagement)}  ` +
      `policy=${statusLine(overview.services.screwPolicy)}  ` +
      `evidence=${statusLine(overview.services.screwEvidence)}  ` +
      `findings=${statusLine(overview.services.screwFindings)}  ` +
      `approvals=${statusLine(overview.services.screwApprovals)}  ` +
      `tools=${statusLine(overview.services.screwTools)}  ` +
      `pi=${statusLine(overview.services.screwPi)}  ` +
      `engine=${statusLine(overview.services.screwEngine)}`,
  );
  lines.push(
    `Pi runtime: ${overview.runtime.runtime} ${overview.runtime.version ?? ''} ` +
      `(${overview.runtime.available ? 'available' : 'unavailable'})`,
  );
  lines.push('');
  if (overview.recentActivity.length === 0) {
    lines.push('Recent activity: (none yet)');
  } else {
    lines.push('Recent activity:');
    for (const activity of overview.recentActivity) {
      lines.push(
        `  #${activity.id} [${activity.actor}] ${activity.kind}: ${activity.message}`,
      );
    }
  }
  lines.push('');
  lines.push('This is the M3 shell. Use `finding` and `report` CLI commands for findings and reports.');
  return lines.join('\n');
}

/**
 * Minimal TTY shell. It reads only through the host QueryFacade and has no
 * persistent state; quitting returns control to the composition root.
 */
export async function runTui(options: TuiOptions): Promise<void> {
  const draw = async (): Promise<string> =>
    formatOverview(await getOverview(options.ctx), options.version);

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.stdout.write(`${await draw()}\n`);
    return;
  }

  const render = async (): Promise<void> => {
    const text = await draw();
    process.stdout.write(`\x1b[2J\x1b[H${text}\n\n[q] quit  [r] refresh\n`);
  };

  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdout.write('\x1b[?1049h');
  await render();

  await new Promise<void>((resolve) => {
    const onData = (data: Buffer | string): void => {
      const key = data.toString();
      if (key === 'q' || key === 'Q' || key === '\u0003') {
        cleanup();
        resolve();
      } else if (key === 'r' || key === 'R') {
        void render();
      }
    };
    const cleanup = (): void => {
      process.stdin.off('data', onData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
    };
    process.stdin.on('data', onData);
  });

  process.stdout.write('\x1b[?1049l');
}
