import http from 'node:http';
import path from 'node:path';
import { getPlatformAdapter } from '../packages/adapters';
import { openLoginWindow } from '../packages/adapters/browser';
import { BookingAssistant } from '../packages/checker/bookingAssistant';
import { CheckEngine } from '../packages/checker/checkEngine';
import { MonitoringScheduler } from '../packages/checker/scheduler';
import { CheckRunRepository } from '../packages/db/checkRunRepo';
import { openDatabase } from '../packages/db/database';
import { TrackerRepository } from '../packages/db/trackerRepo';
import { EmailNotifier } from '../packages/mailer/emailNotifier';
import type {
  CreateTrackerInput,
  GlobalSettings,
  UpdateTrackerInput,
  UpdateTrackerSettingsInput,
} from '../packages/shared/types';

const PORT = Number(process.env.API_PORT || 3456);
const DB_PATH = path.resolve(process.env.DATABASE_URL || './data/order-table.sqlite');

function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? (JSON.parse(raw) as T) : ({} as T));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
}

async function main() {
  const db = await openDatabase(DB_PATH);
  const repo = new TrackerRepository(db);
  const checkRunRepo = new CheckRunRepository(db);
  const checkEngine = new CheckEngine(repo, checkRunRepo);
  const scheduler = new MonitoringScheduler(
    repo,
    checkRunRepo,
    checkEngine,
    new EmailNotifier(),
    new BookingAssistant(repo)
  );
  scheduler.start();

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
    const pathname = url.pathname;

    try {
      if (pathname === '/api/health' && req.method === 'GET') {
        return sendJson(res, 200, { ok: true, dbPath: DB_PATH });
      }

      if (pathname === '/api/scheduler/status' && req.method === 'GET') {
        return sendJson(res, 200, scheduler.getStatus());
      }

      if (pathname === '/api/browser/open-login' && req.method === 'POST') {
        const body = await readJsonBody<{ target_url: string }>(req);
        await openLoginWindow(body.target_url);
        return sendJson(res, 200, { opened: true });
      }

      if (pathname === '/api/settings/test-email' && req.method === 'POST') {
        const body = await readJsonBody<Partial<GlobalSettings>>(req);
        const merged = Object.keys(body).length > 0 ? repo.updateGlobalSettings(body) : repo.getGlobalSettings();
        const result = await new EmailNotifier().sendTestEmail(merged);
        return sendJson(res, 200, result);
      }

      if (pathname === '/api/settings') {
        if (req.method === 'GET') {
          return sendJson(res, 200, repo.getGlobalSettings());
        }
        if (req.method === 'PATCH') {
          const body = await readJsonBody<Partial<GlobalSettings>>(req);
          const updated = repo.updateGlobalSettings(body);
          scheduler.restartWithNewInterval(updated.check_interval_minutes);
          return sendJson(res, 200, updated);
        }
      }

      if (pathname === '/api/trackers' && req.method === 'GET') {
        return sendJson(res, 200, repo.listTrackers());
      }

      if (pathname === '/api/trackers' && req.method === 'POST') {
        const body = await readJsonBody<CreateTrackerInput>(req);
        const created = repo.createTracker(body);
        return sendJson(res, 201, created);
      }

      const idMatch = pathname.match(/^\/api\/trackers\/(\d+)$/);
      if (idMatch) {
        const id = Number(idMatch[1]);
        if (req.method === 'GET') {
          const tracker = repo.getTrackerById(id);
          if (!tracker) return sendJson(res, 404, { error: '找不到追蹤器' });
          return sendJson(res, 200, tracker);
        }
        if (req.method === 'PATCH') {
          const body = await readJsonBody<UpdateTrackerInput>(req);
          return sendJson(res, 200, repo.updateTracker(id, body));
        }
        if (req.method === 'DELETE') {
          const deleted = repo.deleteTracker(id);
          if (!deleted) return sendJson(res, 404, { error: '找不到追蹤器' });
          return sendJson(res, 200, { deleted: true });
        }
      }

      const activeMatch = pathname.match(/^\/api\/trackers\/(\d+)\/active$/);
      if (activeMatch && req.method === 'PATCH') {
        const id = Number(activeMatch[1]);
        const body = await readJsonBody<{ is_active: boolean }>(req);
        return sendJson(res, 200, repo.setTrackerActive(id, Boolean(body.is_active)));
      }

      if (pathname === '/api/check-runs' && req.method === 'GET') {
        const trackerIdParam = url.searchParams.get('trackerId');
        const limitParam = url.searchParams.get('limit');
        const trackerId = trackerIdParam ? Number(trackerIdParam) : undefined;
        const limit = limitParam ? Number(limitParam) : undefined;
        return sendJson(res, 200, checkRunRepo.listCheckRuns({ trackerId, limit }));
      }

      const checkNowMatch = pathname.match(/^\/api\/trackers\/(\d+)\/check-now$/);
      if (checkNowMatch && req.method === 'POST') {
        const id = Number(checkNowMatch[1]);
        return sendJson(res, 200, await scheduler.runSingleTrackerWithNotifications(id));
      }

      const detectMatch = pathname.match(/^\/api\/trackers\/(\d+)\/detect-branches$/);
      if (detectMatch && req.method === 'POST') {
        const id = Number(detectMatch[1]);
        const tracker = repo.getTrackerById(id);
        if (!tracker) return sendJson(res, 404, { error: '找不到追蹤器' });
        const adapter = getPlatformAdapter(tracker.platform);
        const branchNames = await adapter.detectBranches(tracker.booking_url);
        return sendJson(res, 200, repo.syncBranches(id, branchNames));
      }

      const branchMatch = pathname.match(/^\/api\/trackers\/(\d+)\/branches$/);
      if (branchMatch) {
        const id = Number(branchMatch[1]);
        if (req.method === 'PATCH') {
          const body = await readJsonBody<{ branch_name: string; is_selected: boolean }>(req);
          return sendJson(
            res,
            200,
            repo.setBranchSelected(id, body.branch_name, Boolean(body.is_selected))
          );
        }
        if (req.method === 'POST') {
          const body = await readJsonBody<{ branch_name: string }>(req);
          return sendJson(res, 200, repo.addManualBranch(id, body.branch_name));
        }
      }

      const datesToggleMatch = pathname.match(/^\/api\/trackers\/(\d+)\/dates\/toggle$/);
      if (datesToggleMatch && req.method === 'POST') {
        const id = Number(datesToggleMatch[1]);
        const body = await readJsonBody<{ date: string }>(req);
        return sendJson(res, 200, repo.toggleDate(id, body.date));
      }

      const datesMatch = pathname.match(/^\/api\/trackers\/(\d+)\/dates$/);
      if (datesMatch && req.method === 'DELETE') {
        const id = Number(datesMatch[1]);
        return sendJson(res, 200, repo.clearAllDates(id));
      }

      const settingsMatch = pathname.match(/^\/api\/trackers\/(\d+)\/settings$/);
      if (settingsMatch && req.method === 'PATCH') {
        const id = Number(settingsMatch[1]);
        const body = await readJsonBody<UpdateTrackerSettingsInput>(req);
        return sendJson(res, 200, repo.updateSettings(id, body));
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      const message = err instanceof Error ? err.message : '伺服器內部錯誤';
      sendJson(res, 400, { error: message });
    }
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[OrderTable API] Listening on http://127.0.0.1:${PORT} (DB: ${DB_PATH})`);
  });

  process.on('SIGINT', () => {
    db.close();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
