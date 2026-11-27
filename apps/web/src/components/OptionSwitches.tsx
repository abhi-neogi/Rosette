// Switches for the app's options: on the profile, each person's own; on the admin page, the site's for everyone.
import { useOptions, useSetOption, type OptionKey } from '../api/options';

export default function OptionSwitches({ site = false }: { site?: boolean }) {
  const q = useOptions();
  const set = useSetOption(site);
  if (q.isPending) return <p className="muted small">Loading…</p>;
  if (q.isError) return <p className="error small">{q.error.message}</p>;
  return (
    <div className="opt-list">
      {(Object.entries(q.data) as [OptionKey, (typeof q.data)[OptionKey]][]).map(([k, o]) => {
        const offForAll = !site && !o.site;
        return (
          <label key={k} className="check opt">
            <input
              type="checkbox"
              checked={site ? o.site : o.mine && o.site}
              disabled={set.isPending || offForAll}
              onChange={(e) => set.mutate({ [k]: e.target.checked })}
            />
            <span>
              <b>{o.name}</b>
              <span className="muted small">
                {o.about}
                {offForAll ? ' Turned off for everyone by the admin.' : ''}
                {site && !o.site ? ' Off for everyone.' : ''}
              </span>
            </span>
          </label>
        );
      })}
      {set.isError && <p className="error small">{set.error.message}</p>}
    </div>
  );
}
