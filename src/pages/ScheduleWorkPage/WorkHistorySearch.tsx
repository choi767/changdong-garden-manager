import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { PreparationWorkLog, WorkLog } from "../../domain/entities/models";
import { preparationDate } from "../../domain/services/preparationWork";
import WorkTypeOptions from "../../components/common/WorkTypeOptions";

const workTypeAliases: Record<string, string> = {
  "로터리": "경운(로터리 포함)",
  "경운": "경운(로터리 포함)",
  "방제(토양 벌레잡기)": "방제(토양 수작업벌레잡기)",
  "흙보충": "흙 보충"
};

function workTypesOf(log: WorkLog | PreparationWorkLog): string[] {
  return log.workType.split(/[,，]/).map((part) => part.trim()).filter(Boolean)
    .map((part) => Object.hasOwn(workTypeAliases, part) ? workTypeAliases[part] : part);
}

function recentStart(end: string): string {
  const date = new Date(`${end}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 29);
  return date.toISOString().slice(0, 10);
}

function resultKey(log: WorkLog | PreparationWorkLog): string {
  if ("targets" in log) return `preparation:${log.id}`;
  return log.batchId ? `batch:${log.batchId}` : `work:${log.id}`;
}

export default function WorkHistorySearch({ logs, preparationLogs, renderTarget, renderPreparationTarget, renderPlant }: {
  logs: WorkLog[];
  preparationLogs: PreparationWorkLog[];
  renderTarget: (log: WorkLog) => ReactNode;
  renderPreparationTarget: (log: PreparationWorkLog) => ReactNode;
  renderPlant: (plantId: string | null) => string;
}) {
  const [today] = useState(() => preparationDate());
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState<{ start: string; end: string; types: string[] } | null>(null);
  const [error, setError] = useState("");
  const searchButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  function closeResults() {
    setQuery(null);
    searchButton.current?.focus();
  }

  useEffect(() => {
    if (!query) return;
    closeButton.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeResults();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [query]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    const start = String(input.get("start") ?? "");
    const end = String(input.get("end") ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
      setError("시작일과 종료일을 모두 입력해 주세요.");
      return;
    }
    if (start > end) {
      setError("종료일은 시작일과 같거나 그 이후여야 합니다.");
      return;
    }
    setError("");
    setQuery({ start, end, types: selected });
  }

  const seen = new Set<string>();
  const results = query ? [...logs, ...preparationLogs].filter((log) => log.workDate >= query.start && log.workDate <= query.end
    && (!query.types.length || workTypesOf(log).some((type) => query.types.includes(type))))
    .sort((a, b) => b.workDate.localeCompare(a.workDate) || b.createdAt.localeCompare(a.createdAt))
    .filter((log) => {
      const key = resultKey(log);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }) : [];

  return <section className="panel work-history-search">
    <h2>작업내용 검색</h2>
    <form className="form-stack" noValidate onSubmit={search}>
      <div className="work-search-dates">
        <label>시작일 <input type="date" name="start" defaultValue={recentStart(today)} required /></label>
        <label>종료일 <input type="date" name="end" defaultValue={today} required /></label>
      </div>
      <details className="work-type-fieldset work-search-types">
        <summary>작업종류선택</summary>
        <WorkTypeOptions selected={selected} onChange={setSelected} />
        {selected.length > 0 && <button className="secondary-button compact-action" type="button" onClick={() => setSelected([])}>선택 해제</button>}
      </details>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div><button className="primary-button" type="submit" ref={searchButton}>검색</button></div>
    </form>
    {query && <div className="modal-backdrop work-search-backdrop">
      <section className="modal-panel work-search-results" role="dialog" aria-labelledby="work-search-results-title">
        <header className="work-search-results-header">
          <div>
            <h2 id="work-search-results-title">작업 검색 결과</h2>
            <p>{query.start} ~ {query.end} · {results.length}건</p>
          </div>
          <button className="secondary-button compact-action" type="button" ref={closeButton} onClick={closeResults}>끄기</button>
        </header>
        <div className="work-search-result-list">
          {!results.length && <p className="empty-text">조건에 맞는 작업이 없습니다.</p>}
          {results.length > 0 && <ul>
            {results.map((log) => <li key={resultKey(log)}>
              <p><strong>{log.workDate} · {log.workType}{"targets" in log && " · 준비작업"}</strong></p>
              <p>{"targets" in log ? renderPreparationTarget(log) : <>
                {renderTarget(log)}{log.managementSheetPlantId && <> · {renderPlant(log.managementSheetPlantId)}</>}
              </>}</p>
              {log.content.trim() && <p className="preparation-work-content">{log.content}</p>}
            </li>)}
          </ul>}
        </div>
      </section>
    </div>}
  </section>;
}
