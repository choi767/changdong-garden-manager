import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { GripHorizontal } from "lucide-react";
import ZoneMap from "./ZoneMap";
import { useGardenStore } from "../../stores/gardenStore";

export default function ZoneMapPopup({ onClose }: { onClose: () => void }) {
  const data = useGardenStore((state) => state.data);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [top, setTop] = useState<number | null>(null);
  const popup = useRef<HTMLElement>(null);
  const drag = useRef<{ pointerId: number; offset: number } | null>(null);
  const zones = data?.zones.filter((zone) => data.beds.some((bed) => bed.zoneId === zone.id))
    .sort((a, b) => a.zoneNumber - b.zoneNumber) ?? [];
  const selected = zones.find((zone) => zone.id === selectedId) ?? zones[0];

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || !popup.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, offset: event.clientY - popup.current.getBoundingClientRect().top };
  }

  return <section ref={popup} className="zone-map-popup" role="dialog" aria-labelledby="zone-map-popup-title"
    style={top === null ? undefined : { "--map-popup-top": `${top}px` } as CSSProperties}
    onKeyDown={(event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }}>
    <header className="zone-map-popup-header">
      <h2 id="zone-map-popup-title">지도</h2>
      <button type="button" className="zone-map-handle" aria-label="지도 창 위아래로 이동" autoFocus
        onPointerDown={startDrag}
        onPointerMove={(event) => {
          if (drag.current?.pointerId === event.pointerId) setTop(event.clientY - drag.current.offset);
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onKeyDown={(event) => {
          if (!popup.current || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
          event.preventDefault();
          setTop(popup.current.getBoundingClientRect().top + (event.key === "ArrowUp" ? -32 : 32));
        }}>
        <GripHorizontal size={22} aria-hidden="true" />
      </button>
      <button type="button" className="secondary-button" onClick={onClose}>끄기</button>
    </header>
    <div className="zone-map-choices" role="group" aria-label="존 선택">
      {zones.map((zone) => <button key={zone.id} type="button" className="secondary-button"
        aria-pressed={selected?.id === zone.id} onClick={() => setSelectedId(zone.id)}>Zone {zone.zoneNumber}</button>)}
    </div>
    <div className="zone-map-fit" role="region" aria-label={selected ? `${selected.name} 틀 번호 지도` : "틀 번호 지도"}>
      {data && selected && <ZoneMap data={data} zone={selected} />}
      {!data && <p>지도 데이터를 불러오는 중입니다.</p>}
    </div>
  </section>;
}
