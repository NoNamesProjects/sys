import { requireOperator } from '../../lib/auth';
import { orchestrator } from '../../lib/orchestrator';
import { Sidebar } from '../../components/Sidebar';
import { EnvBar } from '../../components/ui';
import { UploadForm } from '../../components/UploadForm';
import type { HealthEnv } from '../../lib/types';

export default async function UploadPage() {
  await requireOperator();
  let health: HealthEnv | null = null;
  try {
    health = await orchestrator.health();
  } catch {
    /* orchestrator down — still show the form */
  }
  return (
    <div className="app">
      <Sidebar active="upload" reviewCount={0} mode={health?.env ?? 'sandbox'} />
      <div className="main">
        {health ? <EnvBar health={health} /> : null}
        <div className="content" style={{ maxWidth: 1120 }}>
          <div className="phead">
            <div>
              <div className="peyebrow">Νέα παρτίδα</div>
              <h1 className="ptitle">Ανέβασμα παραγγελιών</h1>
              <div className="psub">
                Ανέβασε ένα CSV με τις παραγγελίες σου. Πρώτα «Δοκιμή» για έλεγχο, μετά
                «Επεξεργασία» για έκδοση.
              </div>
            </div>
          </div>
          <UploadForm />
        </div>
      </div>
    </div>
  );
}
