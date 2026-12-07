import { useEffect, useRef, useState, type PointerEvent } from "react";
import ZoneMap from "../../components/common/ZoneMap";
import type { AppData, Zone } from "../../domain/entities/models";
import { useGardenStore } from "../../stores/gardenStore";

function zoneName(zone: Zone) {
  return zone.zoneNumber === 6 ? "Zone 6 (염호리)" : `Zone ${zone.zoneNumber}`;
}

function MapDialog({ data, zone, onClose }: { data: AppData; zone: Zone; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    const view = viewport.current;
    if (event.pointerType !== "mouse" || event.button !== 0 || !view) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, left: view.scrollLeft, top: view.scrollTop };
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || event.pointerType !== "mouse") return;
    viewport.current?.scrollTo(start.left + start.x - event.clientX, start.top + start.y - event.clientY);
  }

  return <dialog ref={dialog} className="zone-map-dialog" aria-labelledby="zone-map-title" onCancel={(event) => {
    event.preventDefault();
    onClose();
  }}>
    <header className="zone-map-dialog-header">
      <h2 id="zone-map-title">{zoneName(zone)} 지도</h2>
      <button type="button" className="secondary-button" onClick={onClose} autoFocus>끄기</button>
    </header>
    <div className="zone-map-viewport" ref={viewport} tabIndex={0} role="region" aria-label="틀 번호 지도">
      <div className="zone-map-stage" onPointerDown={startDrag} onPointerMove={moveDrag} onLostPointerCapture={() => { drag.current = null; }}>
        <ZoneMap data={data} zone={zone} />
      </div>
    </div>
  </dialog>;
}

export default function ZoneMapPage() {
  const data = useGardenStore((state) => state.data);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (!data) return null;
  const zones = data.zones.filter((zone) => data.beds.some((bed) => bed.zoneId === zone.id))
    .sort((a, b) => a.zoneNumber - b.zoneNumber);
  const selected = zones.find((zone) => zone.id === selectedId);

  return <div className="page">
    <header className="page-header"><h1>지도</h1></header>
    <section className="panel">
      <h2>존 선택</h2>
      <div className="zone-map-choices">
        {zones.map((zone) => <button key={zone.id} type="button" className="secondary-button" aria-haspopup="dialog" onClick={() => setSelectedId(zone.id)}>{zoneName(zone)}</button>)}
      </div>
    </section>
    {selected && <MapDialog key={selected.id} data={data} zone={selected} onClose={() => setSelectedId(null)} />}
  </div>;
}
