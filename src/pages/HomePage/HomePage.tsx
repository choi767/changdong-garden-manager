import { FormEvent, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import ZoneMap from "../../components/common/ZoneMap";
import StatusPill from "../../components/common/StatusPill";
import { getActiveGroupForBedId, getBedLabelList, getCurrentBedsForGroup, getGroupSheet, getSheetPlants, makeSheetPlantDisplayNameMap } from "../../domain/services/selectors";
import { useGardenStore } from "../../stores/gardenStore";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export default function HomePage() {
  const data = useGardenStore((state) => state.data);
  const navigate = useNavigate();
  const [highlightGroupId, setHighlightGroupId] = useState<string | null>(null);
  const [searchZone, setSearchZone] = useState("");
  const [searchGroup, setSearchGroup] = useState("");
  const [searchMessage, setSearchMessage] = useState("");
  const bedButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  if (!data) return <div className="page"><p>데이터를 준비하고 있습니다.</p></div>;

  const appData = data;
  const activeGroups = appData.managementGroups
    .filter((group) => group.status === "ACTIVE")
    .sort((a, b) => a.zoneNumber - b.zoneNumber || a.groupNumber - b.groupNumber);
  const mapZones = appData.zones.filter((zone) => appData.beds.some((bed) => bed.zoneId === zone.id));

  function groupPlantNames(groupId: string): string {
    const sheet = getGroupSheet(appData, groupId);
    if (!sheet) return "등록 식물 없음";
    const sheetPlants = getSheetPlants(appData, sheet.id);
    const displayNames = makeSheetPlantDisplayNameMap(sheetPlants);
    const names = sheetPlants
      .map((item) => displayNames.get(item.id))
      .filter((name): name is string => Boolean(name))
      .sort((a, b) => a.localeCompare(b, "ko-KR"));
    return names.length ? names.join(", ") : "등록 식물 없음";
  }

  async function onFindGroup(event: FormEvent) {
    event.preventDefault();
    const zoneNumber = Number(searchZone);
    const groupNumber = Number(searchGroup);

    if (!zoneNumber || !groupNumber) {
      setSearchMessage("존번호와 그룹번호를 입력하세요.");
      return;
    }

    const group = activeGroups.find((item) => item.zoneNumber === zoneNumber && item.groupNumber === groupNumber);
    if (!group) {
      setHighlightGroupId(null);
      setSearchMessage(`Z${zoneNumber}-G${groupNumber} 활성 관리그룹이 없습니다.`);
      return;
    }

    const beds = getCurrentBedsForGroup(appData, group.id);
    const firstBed = beds[0];
    setSearchMessage(`${group.displayCode} 찾았습니다.`);
    setHighlightGroupId(group.id);
    window.setTimeout(() => {
      if (firstBed) {
        bedButtonRefs.current[firstBed.id]?.scrollIntoView({ behavior: "smooth", block: "start", inline: "nearest" });
      }
    }, 40);
    await wait(2500);
    setHighlightGroupId((current) => (current === group.id ? null : current));
  }

  async function onMapBedClick(bedId: string) {
    const bed = appData.beds.find((item) => item.id === bedId);
    if (!bed) return;
    const activeGroup = getActiveGroupForBedId(appData, bed.id);
    if (!activeGroup) {
      navigate(`/beds/${bed.id}`);
      return;
    }

    const sheet = getGroupSheet(appData, activeGroup.id);
    const groupBeds = getCurrentBedsForGroup(appData, activeGroup.id);
    const plantNames = groupPlantNames(activeGroup.id);
    setHighlightGroupId(activeGroup.id);
    await wait(2000);
    const shouldMove = window.confirm(`${activeGroup.displayCode} (${getBedLabelList(groupBeds)}) (${plantNames}) 관리표 상세보기로 이동할까요?`);
    setHighlightGroupId(null);
    if (shouldMove && sheet) navigate(`/sheets/${sheet.id}`);
  }

  return (
    <div className="page home-page">
      <div className="home-fixed-top">
        <header className="home-header">
          <p className="home-welcome">정원에 오신 느낌으로...</p>
          <h1>틀밭 농장 관리</h1>
          <p className="home-subtitle">당신의 경작틀, 식물과 작업내용을 관리합니다</p>
          <p className="home-version">틀밭관리 v2.7.0</p>
        </header>

        <div className="home-map-actions">
          <form className="home-find-form" onSubmit={(event) => void onFindGroup(event)}>
            <label>
              <input
                type="number"
                min="1"
                inputMode="numeric"
                value={searchZone}
                onChange={(event) => setSearchZone(event.target.value)}
                aria-label="존번호"
                placeholder="존"
              />
            </label>
            <label>
              <input
                type="number"
                min="1"
                inputMode="numeric"
                value={searchGroup}
                onChange={(event) => setSearchGroup(event.target.value)}
                aria-label="그룹번호"
                placeholder="그룹"
              />
            </label>
            <button type="submit" className="primary-button">찾기</button>
          </form>
          <Link className="secondary-button compact-action home-preparation-link" to="/preparation">준비작업 기록</Link>
          {searchMessage && <p className="home-find-message">{searchMessage}</p>}
        </div>
      </div>

      <div className="home-scroll-area">
        <section className="home-map-section">
          <div className="garden-map zone-map-shell" aria-label="틀밭 배치도">
            <div className="zone-map-list">
              {mapZones.map((zone) => (
                <ZoneMap
                  key={zone.id}
                  data={appData}
                  zone={zone}
                  highlightGroupId={highlightGroupId}
                  onBedClick={(id) => void onMapBedClick(id)}
                  onBedRef={(id, element) => { bedButtonRefs.current[id] = element; }}
                />
              ))}
            </div>
          </div>
        </section>

        <section className="home-summary-section">
          <aside className="summary-panel">
            <h2>활성 관리그룹</h2>
            <div className="home-group-list">
              {activeGroups.map((group) => {
                const beds = getCurrentBedsForGroup(appData, group.id);
                const sheet = getGroupSheet(appData, group.id);
                return (
                  <article className="home-group-row" key={group.id} onMouseEnter={() => setHighlightGroupId(group.id)} onMouseLeave={() => setHighlightGroupId(null)} onClick={() => sheet && navigate(`/sheets/${sheet.id}`)}>
                    <div className="home-group-main">
                      <strong>{group.displayCode}</strong>
                      <span>{getBedLabelList(beds)}</span>
                    </div>
                    <small>관리시작 {group.startDate} <span className="group-plant-names">({groupPlantNames(group.id)})</span></small>
                    <StatusPill status={group.status} />
                  </article>
                );
              })}
              {activeGroups.length === 0 && <p className="empty-text">현재 관리 중인 그룹이 없습니다.</p>}
            </div>
          </aside>
        </section>
      </div>
    </div>
  );
}


