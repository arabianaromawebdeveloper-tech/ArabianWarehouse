import { Layers, Save } from "lucide-react";
import type { PortalDto } from "../../auth/types";
import type { PlotPhase } from "../../ui/usePlotPhase";
import { PlotReveal } from "../PlotReveal";

interface PortalEditDraft {
  name: string;
  code: string;
  isActive: boolean;
}

interface AdminPortalsSectionProps {
  phase: PlotPhase;
  reducedMotion: boolean;
  portals: PortalDto[];
  portalEdits: Record<number, PortalEditDraft>;
  loadingPortals: boolean;
  savingSlot: number | null;
  onChangePortalEdit: (slotNumber: number, draft: PortalEditDraft) => void;
  onSavePortal: (slotNumber: number) => void;
}

export function AdminPortalsSection({
  phase,
  reducedMotion,
  portals,
  portalEdits,
  loadingPortals,
  savingSlot,
  onChangePortalEdit,
  onSavePortal,
}: AdminPortalsSectionProps) {
  return (
    <PlotReveal
      phase={phase}
      step={5}
      reducedMotion={reducedMotion}
      ready={!loadingPortals}
      specCode="SEC-04 · PORTALS"
      blueprintTitle="Five Permanent Portal Slots"
    >
      <section className="admin-rki-card">
        <div className="admin-rki-card-head">
          <div>
            <h3>
              <Layers size={16} aria-hidden="true" /> Five Permanent Portal Slots
            </h3>
            <p>
              Slot numbers (1–5) are immutable and cannot be added or deleted.
              Historical reports always preserve portal snapshot names captured at
              upload time.
            </p>
          </div>
        </div>

        {loadingPortals && portals.length === 0 ? (
          <div style={{ display: "grid", gap: "10px" }}>
            <div className="admin-rki-skeleton-bar" style={{ width: "80%" }} />
            <div className="admin-rki-skeleton-bar" style={{ width: "70%" }} />
          </div>
        ) : (
          <div className="admin-rki-portal-slot-list">
            {portals.map((p) => {
              const edit = portalEdits[p.slotNumber] ?? {
                name: p.name,
                code: p.code,
                isActive: p.isActive,
              };
              const isDirty =
                edit.name !== p.name ||
                edit.code !== p.code ||
                edit.isActive !== p.isActive;

              return (
                <article
                  key={p.slotNumber}
                  className={`admin-rki-portal-slot-card ${
                    isDirty ? "is-dirty" : ""
                  }`}
                >
                  <div className="admin-rki-portal-slot-header">
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                        flexWrap: "wrap",
                      }}
                    >
                      <strong>Slot {p.slotNumber}</strong>
                      <span
                        className={`admin-rki-pill ${
                          edit.isActive ? "active" : "muted"
                        }`}
                      >
                        {edit.isActive ? "ACTIVE" : "INACTIVE"}
                      </span>
                      {isDirty && (
                        <span className="admin-rki-pill warning">Unsaved</span>
                      )}
                    </div>
                  </div>

                  <div className="admin-rki-portal-slot-fields">
                    <div className="admin-rki-field">
                      <label htmlFor={`portal-code-${p.slotNumber}`}>Code</label>
                      <input
                        id={`portal-code-${p.slotNumber}`}
                        aria-label={`Slot ${p.slotNumber} code`}
                        className="admin-rki-input admin-rki-mono"
                        value={edit.code}
                        onChange={(e) =>
                          onChangePortalEdit(p.slotNumber, {
                            ...edit,
                            code: e.target.value.toUpperCase(),
                          })
                        }
                      />
                    </div>

                    <div className="admin-rki-field">
                      <label htmlFor={`portal-name-${p.slotNumber}`}>
                        Display Name
                      </label>
                      <input
                        id={`portal-name-${p.slotNumber}`}
                        aria-label={`Slot ${p.slotNumber} name`}
                        className="admin-rki-input"
                        value={edit.name}
                        onChange={(e) =>
                          onChangePortalEdit(p.slotNumber, {
                            ...edit,
                            name: e.target.value,
                          })
                        }
                      />
                    </div>

                    <div className="admin-rki-portal-slot-toggle">
                      <label
                        htmlFor={`portal-active-${p.slotNumber}`}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "10px",
                          minHeight: "44px",
                          fontSize: "13px",
                          fontWeight: 700,
                          color: "var(--rki-text-sec)",
                          cursor: "pointer",
                        }}
                      >
                        <input
                          id={`portal-active-${p.slotNumber}`}
                          aria-label={`Slot ${p.slotNumber} active`}
                          type="checkbox"
                          checked={edit.isActive}
                          style={{ width: "20px", height: "20px", accentColor: "#0F766E" }}
                          onChange={(e) =>
                            onChangePortalEdit(p.slotNumber, {
                              ...edit,
                              isActive: e.target.checked,
                            })
                          }
                        />
                        Slot Enabled
                      </label>
                    </div>

                    <div className="admin-rki-portal-slot-save">
                      <button
                        type="button"
                        className={`admin-rki-btn ${
                          isDirty ? "admin-rki-btn-primary" : "admin-rki-btn-outline"
                        }`}
                        style={{ width: "100%" }}
                        disabled={savingSlot === p.slotNumber}
                        onClick={() => onSavePortal(p.slotNumber)}
                      >
                        <Save size={15} aria-hidden="true" /> Save
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </PlotReveal>
  );
}
