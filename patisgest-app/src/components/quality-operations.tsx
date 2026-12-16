"use client";
import { useState, type FormEvent } from 'react';
import {
  addCleaning,
  addIncident,
  addTemperature,
  deleteCleaning,
  deleteIncident,
  deleteTemperature,
  updateCleaning,
  updateIncident,
  updateTemperature,
  type State,
} from '@/lib/patisgest-store';
import { jourLocal } from '@/lib/workspace-data';
import HaccpOneTapPanel from './haccp-one-tap-panel';

const box = 'pg-card pg-card-pad';
const field = 'pg-input';
const btn = 'pg-button';
type Props = { data: State; canEdit: boolean; save: (state: State) => boolean; notify: (message: string) => void };
function trySave(next: () => State, props: Props, success: string): boolean {
  try {
    if (props.save(next())) {
      props.notify(success);
      return true;
    }
    return false;
  } catch (err) {
    props.notify(err instanceof Error ? err.message : 'Opération impossible.');
    return false;
  }
}

export function QualityOperations(props: Props) {
  const { data, canEdit } = props;
  const today = jourLocal();
  const [editTempId, setEditTempId] = useState<string | null>(null);
  const [editCleanId, setEditCleanId] = useState<string | null>(null);

  function temp(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const temperature = Number(f.get('temperature'));
    const max = Number(f.get('max'));
    if (
      trySave(
        () =>
          addTemperature(data, {
            date: String(f.get('date')),
            equipment: String(f.get('equipment')),
            max,
            temperature,
            agent: String(f.get('agent')),
          }),
        props,
        temperature > max
          ? 'Relevé hors seuil enregistré : action requise.'
          : 'Relevé enregistré sous le seuil renseigné.',
      )
    ) {
      form.reset();
    }
  }

  function cleaning(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    if (
      trySave(
        () =>
          addCleaning(data, {
            date: String(f.get('date')),
            zone: String(f.get('zone')),
            agent: String(f.get('agent')),
            done: f.get('done') === 'oui',
          }),
        props,
        'Nettoyage enregistré.',
      )
    ) {
      form.reset();
    }
  }

  function incident(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    if (
      trySave(
        () =>
          addIncident(data, {
            date: String(f.get('date')),
            type: String(f.get('type')),
            description: String(f.get('description')),
            lotId: String(f.get('lot')),
            action: String(f.get('action')),
          }),
        props,
        'Non-conformité ouverte.',
      )
    ) {
      form.reset();
    }
  }

  function close(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    trySave(() => updateIncident(data, id, 'cloturee', String(f.get('action'))), props, 'Non-conformité clôturée.');
  }

  return (
    <>
      <HaccpOneTapPanel
        scopeKey="demo"
        demoState={data}
        onDemoSave={props.save}
        today={today}
        canEdit={canEdit}
      />

      <section className={box}>
        <h2 className="font-bold">Relevés de température</h2>
        {canEdit && (
          <form onSubmit={temp} className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Date<input name="date" type="date" required defaultValue={today} className={field} /></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Équipement<input name="equipment" maxLength={80} required placeholder="Chambre froide" className={field} /></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Agent<input name="agent" maxLength={80} className={field} /></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Température °C<input name="temperature" type="number" min="-100" max="200" step="0.01" required className={`${field} tabular-nums`} /></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Seuil maximum °C<input name="max" type="number" min="-100" max="200" step="0.01" required defaultValue="4" className={`${field} tabular-nums`} /></label>
            <div className="self-end"><button className={btn}>Enregistrer</button></div>
          </form>
        )}
        <div className="mt-4 space-y-2">
          {!data.temperatures.length && <p className="text-sm text-[var(--pg-muted)]">Aucun relevé.</p>}
          {data.temperatures.slice().reverse().map((t) => (
            <div key={t.id} className="border-t border-[var(--pg-line)] py-2 text-sm">
              {canEdit && editTempId === t.id ? (
                <form
                  className="grid gap-2 sm:grid-cols-5 items-end"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    if (
                      trySave(
                        () =>
                          updateTemperature(data, t.id, {
                            equipment: String(fd.get('equipment')),
                            temperature: Number(fd.get('temperature')),
                            max: Number(fd.get('max')),
                            agent: String(fd.get('agent')),
                          }),
                        props,
                        'Relevé modifié ✓',
                      )
                    ) {
                      setEditTempId(null);
                    }
                  }}
                >
                  <input name="equipment" defaultValue={t.equipment} required className={field} />
                  <input name="temperature" type="number" step="0.01" defaultValue={t.temperature} required className={`${field} tabular-nums`} />
                  <input name="max" type="number" step="0.01" defaultValue={t.max} required className={`${field} tabular-nums`} />
                  <input name="agent" defaultValue={t.agent} className={field} />
                  <div className="flex gap-1.5">
                    <button className="pg-button text-xs">OK</button>
                    <button type="button" className="pg-button pg-button-secondary text-xs" onClick={() => setEditTempId(null)}>Annuler</button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="tabular-nums">{t.date}</span> · <b>{t.equipment}</b> · {t.agent || 'Agent non renseigné'}
                    <br />
                    <span className="text-xs text-[var(--pg-muted)] tabular-nums">{t.temperature} °C · maximum saisi {t.max} °C</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <b className={t.temperature > t.max ? 'text-[var(--pg-bad-ink)]' : 'text-[var(--pg-ok-ink)]'}>
                      {t.temperature > t.max ? 'Hors seuil' : 'Sous seuil'}
                    </b>
                    {canEdit && (
                      <>
                        <button type="button" className="pg-button pg-button-secondary text-xs" onClick={() => setEditTempId(t.id)}>Modifier</button>
                        <button type="button" className="pg-button pg-button-secondary pg-danger text-xs" onClick={() => trySave(() => deleteTemperature(data, t.id), props, 'Relevé supprimé.')}>Suppr.</button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className={box}>
        <h2 className="font-bold">Nettoyage</h2>
        {canEdit && (
          <form onSubmit={cleaning} className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Date<input name="date" type="date" required defaultValue={today} className={field} /></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Zone<input name="zone" maxLength={80} required placeholder="Plan de travail" className={field} /></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Agent<input name="agent" maxLength={80} className={field} /></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Effectué ?<select name="done" className={field}><option value="oui">Oui</option><option value="non">Non</option></select></label>
            <div className="self-end"><button className={btn}>Enregistrer</button></div>
          </form>
        )}
        <div className="mt-4 space-y-2">
          {!data.cleanings.length && <p className="text-sm text-[var(--pg-muted)]">Aucun nettoyage enregistré.</p>}
          {data.cleanings.slice().reverse().map((c) => (
            <div key={c.id} className="border-t border-[var(--pg-line)] py-2 text-sm">
              {canEdit && editCleanId === c.id ? (
                <form
                  className="grid gap-2 sm:grid-cols-4 items-end"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    if (
                      trySave(
                        () =>
                          updateCleaning(data, c.id, {
                            zone: String(fd.get('zone')),
                            agent: String(fd.get('agent')),
                            done: fd.get('done') === 'oui',
                          }),
                        props,
                        'Nettoyage modifié ✓',
                      )
                    ) {
                      setEditCleanId(null);
                    }
                  }}
                >
                  <input name="zone" defaultValue={c.zone} required className={field} />
                  <input name="agent" defaultValue={c.agent} className={field} />
                  <select name="done" defaultValue={c.done ? 'oui' : 'non'} className={field}><option value="oui">Effectué</option><option value="non">À faire</option></select>
                  <div className="flex gap-1.5">
                    <button className="pg-button text-xs">OK</button>
                    <button type="button" className="pg-button pg-button-secondary text-xs" onClick={() => setEditCleanId(null)}>Annuler</button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span><span className="tabular-nums">{c.date}</span> · <b>{c.zone}</b> · {c.agent || 'Agent non renseigné'}</span>
                  <div className="flex items-center gap-2">
                    <b className={c.done ? 'text-[var(--pg-ok-ink)]' : 'text-[var(--pg-warn-ink)]'}>{c.done ? 'Effectué' : 'À faire'}</b>
                    {canEdit && (
                      <>
                        <button type="button" className="pg-button pg-button-secondary text-xs" onClick={() => setEditCleanId(c.id)}>Modifier</button>
                        <button type="button" className="pg-button pg-button-secondary pg-danger text-xs" onClick={() => trySave(() => deleteCleaning(data, c.id), props, 'Nettoyage supprimé.')}>Suppr.</button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className={box}>
        <h2 className="font-bold">Non-conformités</h2>
        {canEdit && (
          <form onSubmit={incident} className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Date<input name="date" type="date" required defaultValue={today} className={field} /></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Type<select name="type" className={field}>{['Température', 'DLC dépassée', 'Corps étranger', 'Hygiène', 'Étiquetage', 'Autre'].map((t) => <option key={t} value={t}>{t === 'DLC dépassée' ? 'Date limite dépassée' : t}</option>)}</select></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Description<input name="description" maxLength={500} required className={field} /></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Lot concerné (facultatif)<select name="lot" className={field}><option value="">Aucun</option>{data.lots.map((l) => <option key={l.id} value={l.id}>{l.numero} · {data.articles.find((a) => a.id === l.articleId)?.nom} · {l.site}</option>)}</select></label>
            <label className="text-xs font-semibold text-[var(--pg-muted)]">Action corrective (facultative à l’ouverture)<input name="action" maxLength={500} className={field} /></label>
            <div className="self-end"><button className={btn}>Ouvrir une non-conformité</button></div>
          </form>
        )}
        <div className="mt-4 space-y-3">
          {!data.incidents.length && <p className="text-sm text-[var(--pg-muted)]">Aucune non-conformité.</p>}
          {data.incidents.slice().reverse().map((n) => (
            <article key={n.id} className="rounded-xl border border-[var(--pg-line)] p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b className="tabular-nums">{n.date} · {n.type}</b>
                <div className="flex items-center gap-2">
                  <b className={n.status === 'ouverte' ? 'text-[var(--pg-warn-ink)]' : 'text-[var(--pg-ok-ink)]'}>{n.status === 'ouverte' ? 'Ouverte' : 'Clôturée'}</b>
                  {canEdit && (
                    <button type="button" className="pg-button pg-button-secondary pg-danger text-xs" onClick={() => trySave(() => deleteIncident(data, n.id), props, 'Non-conformité supprimée.')}>
                      Suppr.
                    </button>
                  )}
                </div>
              </div>
              <p className="mt-2">{n.description}</p>
              <p className="mt-1 text-xs text-[var(--pg-muted)]">Lot : {n.lotNumero || '—'} · Action : {n.action || '—'}</p>
              {canEdit && n.status === 'ouverte' && (
                <form onSubmit={(e) => close(e, n.id)} className="mt-3 flex flex-wrap items-end gap-2">
                  <label className="min-w-48 flex-1 text-xs text-[var(--pg-muted)]">Action corrective obligatoire<input name="action" maxLength={500} required defaultValue={n.action} className={field} /></label>
                  <button className={btn}>Clôturer</button>
                </form>
              )}
              {canEdit && n.status === 'cloturee' && (
                <button type="button" className="pg-button pg-button-secondary mt-3 text-xs" onClick={() => trySave(() => updateIncident(data, n.id, 'ouverte', n.action), props, 'Non-conformité rouverte.')}>
                  Rouvrir
                </button>
              )}
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
