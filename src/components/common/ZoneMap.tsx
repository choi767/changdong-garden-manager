import type { AppData, Zone } from "../../domain/entities/models";
import { bedStatusLabel } from "../../domain/enums/status";
import { getActiveGroupForBedId } from "../../domain/services/selectors";
import { zone3MapLayout } from "../../domain/services/zone3";
import { zone6MapLayout } from "../../domain/services/zone6";

type MapPosition = {
  left: number;
  top: number;
  width: number;
  height: number;
};

const zone2ShapePaths: Record<string, string> = {
  4: "M1 1 H99 V61 H66 V99 H1 Z",
  14: "M1 1 H78 V35 H99 V99 H1 Z",
  24: "M42 1 H99 V99 H1 V40 H42 Z"
};

const zoneMapLayouts: Record<number, Record<string, MapPosition>> = {
  6: zone6MapLayout,
  1: {
    1: { left: 3, top: 30, width: 10.5, height: 12.5 },
    2: { left: 13.5, top: 17.5, width: 10.5, height: 12.5 },
    3: { left: 24, top: 5, width: 10.5, height: 12.5 },
    4: { left: 34.5, top: 5, width: 10.5, height: 12.5 },
    5: { left: 55, top: 5, width: 10.5, height: 12.5 },
    6: { left: 65.5, top: 5, width: 10.5, height: 12.5 },
    7: { left: 76, top: 17.5, width: 10.5, height: 12.5 },
    8: { left: 86.5, top: 30, width: 10.5, height: 12.5 },
    9: { left: 24, top: 42.5, width: 10.5, height: 12.5 },
    10: { left: 34.5, top: 42.5, width: 10.5, height: 12.5 },
    11: { left: 34.5, top: 30, width: 10.5, height: 12.5 },
    12: { left: 55, top: 30, width: 10.5, height: 12.5 },
    13: { left: 55, top: 42.5, width: 10.5, height: 12.5 },
    14: { left: 65.5, top: 42.5, width: 10.5, height: 12.5 },
    15: { left: 3, top: 60, width: 10.5, height: 12.5 },
    16: { left: 3, top: 72.5, width: 10.5, height: 12.5 },
    17: { left: 13.5, top: 72.5, width: 10.5, height: 12.5 },
    18: { left: 24, top: 72.5, width: 10.5, height: 12.5 },
    19: { left: 34.5, top: 72.5, width: 10.5, height: 12.5 },
    20: { left: 55, top: 72.5, width: 10.5, height: 12.5 },
    21: { left: 65.5, top: 72.5, width: 10.5, height: 12.5 },
    22: { left: 76, top: 72.5, width: 10.5, height: 12.5 },
    23: { left: 86.5, top: 72.5, width: 10.5, height: 12.5 },
    24: { left: 86.5, top: 60, width: 10.5, height: 12.5 }
  },
  2: {
    1: { left: 0, top: 35.1, width: 9.2, height: 11 },
    2: { left: 0, top: 23.9, width: 9.2, height: 11.1 },
    3: { left: 0, top: 12.7, width: 9.2, height: 11.1 },
    4: { left: 0, top: 0, width: 13.8, height: 12.7 },
    5: { left: 13.5, top: 0, width: 10, height: 7.8 },
    6: { left: 23.5, top: 0, width: 10, height: 7.8 },
    7: { left: 33.4, top: 0, width: 10.1, height: 7.8 },
    8: { left: 33.6, top: 13.6, width: 9.8, height: 12 },
    9: { left: 16, top: 13.6, width: 10, height: 12 },
    10: { left: 15.7, top: 33.2, width: 10.4, height: 13 },
    11: { left: 0, top: 55.1, width: 9.2, height: 10 },
    12: { left: 0, top: 65, width: 9.2, height: 11.3 },
    13: { left: 0, top: 76.3, width: 9.2, height: 12.2 },
    14: { left: 0, top: 88.4, width: 11.8, height: 11.4 },
    15: { left: 11.4, top: 92.4, width: 10.1, height: 7.5 },
    16: { left: 21.5, top: 92.4, width: 10, height: 7.5 },
    17: { left: 31.5, top: 92.4, width: 10.1, height: 7.5 },
    18: { left: 31.2, top: 75.3, width: 10.1, height: 13.3 },
    19: { left: 15.1, top: 75.5, width: 10, height: 13 },
    20: { left: 15.2, top: 56.1, width: 10.1, height: 12 },
    21: { left: 90.8, top: 53.9, width: 9.2, height: 11.1 },
    22: { left: 90.8, top: 65, width: 9.2, height: 11.1 },
    23: { left: 90.8, top: 76.1, width: 9.2, height: 11.1 },
    24: { left: 84.2, top: 87.3, width: 15.8, height: 12.6 },
    25: { left: 76.5, top: 92.4, width: 10, height: 7.5 },
    26: { left: 66.6, top: 92.4, width: 10, height: 7.5 },
    27: { left: 56.6, top: 92.4, width: 10, height: 7.5 },
    28: { left: 56.6, top: 75.1, width: 10, height: 13 },
    29: { left: 75.6, top: 74.8, width: 10, height: 13 },
    30: { left: 75.6, top: 54.3, width: 10, height: 11.1 },
    31: { left: 90.8, top: 36, width: 9.2, height: 9.4 },
    32: { left: 90.8, top: 26.6, width: 9.2, height: 9.4 },
    33: { left: 90.8, top: 17.3, width: 9.2, height: 9.4 },
    34: { left: 90.8, top: 7.9, width: 9.2, height: 9.4 },
    35: { left: 90.8, top: 0.3, width: 9.2, height: 7.6 },
    36: { left: 82.5, top: 0.1, width: 8.3, height: 7.6 },
    37: { left: 74.4, top: 0.1, width: 8.1, height: 7.6 },
    38: { left: 65.6, top: 0.1, width: 8.8, height: 7.6 },
    39: { left: 56.7, top: 0.1, width: 8.9, height: 7.6 },
    40: { left: 57.9, top: 12.7, width: 10, height: 12.2 },
    41: { left: 75.4, top: 12.7, width: 10, height: 12.2 },
    42: { left: 76.1, top: 33.7, width: 9.8, height: 12.2 },
    43: { left: 47, top: 39.1, width: 9, height: 10.5 },
    "43-a": { left: 38.5, top: 31.8, width: 13.2, height: 12.4 },
    "43-b": { left: 51.7, top: 31.8, width: 13.2, height: 12.4 },
    "43-c": { left: 38.5, top: 44.2, width: 13.2, height: 12.4 },
    "43-d": { left: 51.7, top: 44.2, width: 13.2, height: 12.4 },
    44: { left: 0, top: 86, width: 9.2, height: 7 },
    45: { left: 0, top: 93, width: 9.2, height: 7 },
    46: { left: 31.5, top: 86, width: 10.1, height: 8.3 },
    47: { left: 56.6, top: 86, width: 10, height: 8.3 },
    48: { left: 90.8, top: 86, width: 9.2, height: 6.8 },
    49: { left: 90.8, top: 95, width: 9.2, height: 6.8 }
  },
  3: zone3MapLayout,
  4: {
    1: { left: 8, top: 8, width: 14, height: 18.7 },
    2: { left: 32, top: 8, width: 14, height: 18.7 },
    3: { left: 56, top: 8, width: 14, height: 18.7 },
    4: { left: 80, top: 8, width: 14, height: 18.7 },
    5: { left: 8, top: 40.5, width: 14, height: 18.7 },
    6: { left: 32, top: 40.5, width: 14, height: 18.7 },
    7: { left: 56, top: 40.5, width: 14, height: 18.7 },
    8: { left: 80, top: 40.5, width: 14, height: 18.7 },
    9: { left: 8, top: 73, width: 14, height: 18.7 },
    10: { left: 32, top: 73, width: 14, height: 18.7 },
    11: { left: 56, top: 73, width: 14, height: 18.7 },
    12: { left: 80, top: 73, width: 14, height: 18.7 }
  }
};

function fallbackMapPosition(bedNumber: number, zoneNumber: number): MapPosition {
  const cols = zoneNumber === 2 ? 7 : 6;
  const row = Math.floor((bedNumber - 1) / cols);
  const col = (bedNumber - 1) % cols;
  return {
    left: 3 + col * (94 / cols),
    top: 16 + row * 12.5,
    width: 86 / cols,
    height: 10.5
  };
}

function bedMapLabel(displayCode: string, zoneNumber: number, bedNumber: number): string {
  const prefix = `${zoneNumber}-`;
  return displayCode.startsWith(prefix) ? displayCode.slice(prefix.length) : String(bedNumber);
}

function displayOrder(label: string): number {
  const match = label.match(/^(\d+)(?:-([a-d]))?$/);
  if (!match) return Number.MAX_SAFE_INTEGER;
  const base = Number(match[1]);
  const suffixOrder = match[2] ? match[2].charCodeAt(0) - 96 : 0;
  return base * 10 + suffixOrder;
}

function mapPositionFor(zoneNumber: number, key: string, position: MapPosition): MapPosition {
  if (zoneNumber !== 2 || key === "43" || Number(key) > 43 || key.includes("-")) return position;
  return {
    ...position,
    top: position.top * 0.86,
    height: position.height * 0.86
  };
}

export default function ZoneMap({ data: appData, zone, highlightGroupId, onBedClick, onBedRef }: {
  data: AppData;
  zone: Zone;
  highlightGroupId?: string | null;
  onBedClick?: (id: string) => void;
  onBedRef?: (id: string, element: HTMLButtonElement | null) => void;
}) {
  const zoneBeds = appData.beds
    .filter((bed) => bed.zoneId === zone.id)
    .sort((a, b) => displayOrder(bedMapLabel(a.displayCode, zone.zoneNumber, a.bedNumber)) - displayOrder(bedMapLabel(b.displayCode, zone.zoneNumber, b.bedNumber)));
  const zoneLayout = zoneMapLayouts[zone.zoneNumber];

  return (
    <article className={`zone-map-board ${zoneLayout ? "zone-map-drawn" : "zone-map-fallback"}`}>
      <div className="zone-map-heading">
        {onBedClick && <h3 className={zone.zoneNumber === 4 ? "zone-training-title" : ""}>Zone {zone.zoneNumber}{zone.zoneNumber === 6 ? " (염호리)" : ""}</h3>}
        <div className="zone-map-legend" aria-label="범례">
          <span><i className="legend-box fallow" />{bedStatusLabel.FALLOW}</span>
          <span><i className="legend-box preparing" />{bedStatusLabel.PREPARING}</span>
          <span><i className="legend-box active" />{bedStatusLabel.ACTIVE}</span>
          {onBedClick && <span><i className="legend-box selected" />같은 그룹</span>}
        </div>
      </div>
      {zone.zoneNumber === 4 && <p className="zone-training-note">연습용 구역입니다</p>}
      <div className={`zone-map-canvas zone-map-canvas-z${zone.zoneNumber}`}>
        {zoneBeds.map((bed) => {
          const activeGroup = getActiveGroupForBedId(appData, bed.id);
          const isHighlighted = activeGroup && activeGroup.id === highlightGroupId;
          const label = bedMapLabel(bed.displayCode, zone.zoneNumber, bed.bedNumber);
          const mapStatus = activeGroup ? "ACTIVE" : bed.status;
          const position = mapPositionFor(zone.zoneNumber, label, zoneLayout?.[label] ?? fallbackMapPosition(bed.bedNumber, zone.zoneNumber));
          const shapePath = zone.zoneNumber === 2 ? zone2ShapePaths[label] : undefined;
          const isZone2Sector = zone.zoneNumber === 2 && label.startsWith("43-");
          const props = {
            className: `bed-overlay zone-bed-overlay ${shapePath ? `zone-bed-shape zone-bed-shape-${label}` : ""} ${isZone2Sector ? `zone-bed-sector zone-bed-sector-${label.slice(-1)}` : ""} ${zone.zoneNumber === 2 && label === "24" ? "zone-bed-wide-center" : ""} ${zone.zoneNumber === 2 && label === "43" ? "zone-bed-round" : ""} ${mapStatus.toLowerCase()} ${isHighlighted ? "highlight pulse" : ""}`,
            style: {
              left: `${position.left}%`,
              top: `${position.top}%`,
              width: `${position.width}%`,
              height: `${position.height}%`,
              zIndex: zone.zoneNumber === 2 && label === "43" ? 6 : isZone2Sector ? 5 : Math.min(bed.zIndex, 50)
            },
            title: `${bed.displayCode} ${bedStatusLabel[mapStatus]}`
          };
          const content = <>
            {shapePath && <svg aria-hidden="true" className="zone-bed-shape-svg" preserveAspectRatio="none" viewBox="0 0 100 100">
              <path d={shapePath} />
            </svg>}
            <strong style={zone.zoneNumber === 6 && bed.bedNumber <= 8 ? { position: "absolute", top: `${(zone6MapLayout[1].height / 2 / position.height) * 100}%`, transform: "translateY(-50%)" } : undefined}>{label}</strong>
          </>;
          return onBedClick
            ? <button key={bed.id} type="button" {...props} ref={(element) => { onBedRef?.(bed.id, element); }} onClick={() => onBedClick(bed.id)}>{content}</button>
            : <div key={bed.id} {...props}>{content}</div>;
        })}
      </div>
    </article>
  );
}
