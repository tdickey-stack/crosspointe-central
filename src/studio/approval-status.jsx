import React, {useEffect, useMemo, useRef, useState} from "react";
import {packagesForArtwork, studioArtworkFingerprints, studioArtworkKey, studioApprovalStatus} from "./approval-status-model.js";
import {createStudioApprovalStatusMonitor} from "./approval-status-monitor.js";

export function StudioApprovalStatus({project, client, refreshKey}) {
  const [data, setData] = useState({packages: [], loading: true, error: ""});
  const [selectedId, setSelectedId] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [comparison, setComparison] = useState(null);
  const monitor = useRef(null);
  const artworkKey = studioArtworkKey(project);
  const matching = packagesForArtwork(project, data.packages);
  const selected = matching.find(pkg => pkg.id === selectedId) || matching[0];
  const comparing = comparison?.key !== artworkKey;
  const status = useMemo(() => selected ? studioApprovalStatus(project, selected, comparing ? {} : comparison.fingerprints) : null,
    [project, selected, comparing, comparison]);

  useEffect(() => {
    setData({packages: [], loading: true, error: ""});
    if (!client) { setData({packages: [], loading: false, error: "Sign in to see approval status."}); return; }
    const current = createStudioApprovalStatusMonitor({client, projectId: project.id, onChange: setData});
    monitor.current = current;
    current.refresh();
    const refreshVisible = () => { if (!document.hidden) current.refresh(); };
    window.addEventListener("focus", refreshVisible);
    window.addEventListener("online", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    const timer = window.setInterval(refreshVisible, 60000);
    return () => {
      current.dispose();
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener("online", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
      if (monitor.current === current) monitor.current = null;
    };
  }, [client, project.id]);
  useEffect(() => { monitor.current?.refresh(); }, [refreshKey]);
  useEffect(() => { monitor.current?.watch(selected?.id || ""); }, [client, selected?.id]);
  useEffect(() => {
    let canceled = false;
    const timer = window.setTimeout(() => {
      studioArtworkFingerprints(project).then(fingerprints => {
        if (!canceled) setComparison({key: artworkKey, fingerprints});
      }).catch(() => { if (!canceled) setComparison({key: artworkKey, fingerprints: {}}); });
    }, 200);
    return () => { canceled = true; window.clearTimeout(timer); };
  }, [artworkKey]);

  const label = data.loading ? "Checking approval status…" : data.error ? "Status unavailable" : !status ? "No linked approval" : comparing ? "Checking artwork…" : status.label;
  const tone = data.loading || data.error || comparing || !status ? "neutral" : status.status;
  return <section className="studio-approval-status" aria-label="Approval status">
    <div className="studio-approval-status-bar">
      <div className="studio-approval-status-heading"><span className="studio-kicker">APPROVAL STATUS</span>
        <span className={`studio-approval-badge is-${tone}`} role="status">{label}</span></div>
      <div className="studio-approval-status-actions">
        {selected && <><button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? "Hide details" : "View details"}</button>
          <a href={`/approvals?packageId=${encodeURIComponent(selected.id)}`} target="_blank" rel="noopener noreferrer">Open review ↗</a></>}
        <button type="button" onClick={() => monitor.current?.refresh()} aria-label="Refresh approval status">Refresh</button>
      </div>
    </div>
    {data.error && <p className="studio-approval-status-note" role="alert">{data.error}</p>}
    {!data.loading && !data.error && !selected && <p className="studio-approval-status-note">No linked approval request is available to your account. Use Submit for Approval to start one or link an existing request.</p>}
    {status?.editedCount > 0 && !comparing && <p className="studio-approval-status-note">Studio has edits that have not been submitted. The review below applies to the saved approval versions.</p>}
    {expanded && selected && status && <div className="studio-approval-status-details">
      {matching.length > 1 ? <label className="studio-field"><span>Approval request</span><select value={selected.id} onChange={event => setSelectedId(event.target.value)}>
        {matching.map(pkg => <option key={pkg.id} value={pkg.id}>{pkg.title}</option>)}
      </select></label> : <strong>{selected.title}</strong>}
      <p>{status.approvedCount} of {status.totalCount} items approved. Status applies to the versions saved in Approvals.</p>
      <ul>{status.items.map(item => <li key={item.key}><span>{item.label}{item.version ? ` · V${item.version}` : ""}</span>
        <span className={`studio-approval-badge is-${item.edited ? "unsubmitted_changes" : item.status}`}>{item.edited ? "Unsubmitted changes" : item.statusLabel}</span>
        {item.edited && <small>Submitted version: {item.statusLabel}</small>}</li>)}</ul>
      {status.unknownCount > 0 && <p>Some older submissions cannot be compared with this artwork. Their status refers to the submitted version.</p>}
    </div>}
  </section>;
}
