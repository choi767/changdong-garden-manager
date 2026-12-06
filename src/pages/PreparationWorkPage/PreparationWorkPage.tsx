import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PreparationWorkForm } from "../../components/preparation/PreparationWork";
import { canRecordPreparation } from "../../domain/services/preparationWork";
import { useGardenStore } from "../../stores/gardenStore";

export default function PreparationWorkPage() {
  const data = useGardenStore((state) => state.data);
  const [params] = useSearchParams();
  const initialBedId = params.get("bedId");
  const [selectedIds, setSelectedIds] = useState<string[]>(() => initialBedId ? [initialBedId] : []);

  if (!data) return null;
  const beds = data.beds.filter((bed) => canRecordPreparation(data, bed))
    .sort((a, b) => a.zoneNumber - b.zoneNumber || a.displayCode.localeCompare(b.displayCode, "ko", { numeric: true }));
  const zones = data.zones.filter((zone) => beds.some((bed) => bed.zoneId === zone.id))
    .sort((a, b) => a.zoneNumber - b.zoneNumber);
  const selectedBeds = beds.filter((bed) => selectedIds.includes(bed.id));
  const unavailable = selectedIds.length !== selectedBeds.length;

  return <div className="page narrow">
    <header className="page-header">
      <h1>준비작업 기록</h1>
      <Link className="secondary-button" to="/">홈 지도</Link>
    </header>
    {beds.length === 0 ? <section className="panel"><p>준비중인 틀이 없습니다. 홈 지도에서 틀을 골라 준비중으로 변경해 주세요.</p></section> : <>
      <section className="panel form-stack">
        <h2>작업한 틀 선택</h2>
        {zones.map((zone) => <fieldset className="preparation-choices" key={zone.id} disabled={data.photosPending}>
          <legend>{zone.name}</legend>
          <div className="preparation-choice-list">
            {beds.filter((bed) => bed.zoneId === zone.id).map((bed) => <label key={bed.id}>
              <input type="checkbox" checked={selectedIds.includes(bed.id)} onChange={(event) => {
                setSelectedIds((ids) => event.target.checked ? [...ids, bed.id] : ids.filter((id) => id !== bed.id));
              }} />{bed.displayCode}
            </label>)}
          </div>
        </fieldset>)}
        {unavailable && <div className="button-row">
          <p className="form-error" role="alert">선택한 틀 중 준비중 상태가 아닌 틀이 있습니다.</p>
          <button className="secondary-button" type="button" onClick={() => setSelectedIds(selectedBeds.map((bed) => bed.id))}>선택에서 제외</button>
        </div>}
        <p aria-live="polite">{selectedBeds.length}개 선택{selectedBeds.length > 0 && ` · ${selectedBeds.map((bed) => bed.displayCode).join(", ")}`}</p>
      </section>
      <section className="panel">
        <h2>작업 내용 입력</h2>
        <PreparationWorkForm target={selectedIds.length && !unavailable ? { bedIds: selectedIds } : null}
          readOnly={data.photosPending} onSaved={() => setSelectedIds([])} />
      </section>
    </>}
  </div>;
}
