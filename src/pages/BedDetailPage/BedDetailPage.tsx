import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import StatusPill from "../../components/common/StatusPill";
import RecordPhotoGallery from "../../components/common/RecordPhotoGallery";
import { BedPreparationWork } from "../../components/preparation/PreparationWork";
import { isBedAvailable } from "../../domain/services/groupRules";
import { photosForTarget } from "../../domain/services/photoRules";
import { getActiveGroupForBedId } from "../../domain/services/selectors";
import { useGardenStore } from "../../stores/gardenStore";

export default function BedDetailPage() {
  const { bedId } = useParams();
  const data = useGardenStore((state) => state.data);
  const setBedPreparation = useGardenStore((state) => state.setBedPreparation);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  if (!data) return null;
  const bed = data.beds.find((item) => item.id === bedId);
  if (!bed) return <div className="page"><p>존재하지 않는 틀입니다.</p></div>;
  const group = getActiveGroupForBedId(data, bed.id);
  const histories = data.statusHistories.filter((history) => history.targetType === "BED" && history.targetId === bed.id);
  const pastMemberships = data.memberships.filter((item) => item.bedId === bed.id && !item.isCurrent);
  const workLogs = data.workLogs.filter((item) => item.bedIds?.includes(bed.id))
    .sort((a, b) => b.workDate.localeCompare(a.workDate) || b.createdAt.localeCompare(a.createdAt));
  const workSchedules = data.scheduleReminders.filter((item) => !item.isDone && item.bedIds?.includes(bed.id))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const canManage = !group && isBedAvailable(bed);
  const isPreparing = bed.status === "PREPARING";

  async function changePreparation(id: string) {
    setSaving(true);
    setError("");
    try {
      await setBedPreparation(id, !isPreparing);
    } catch (err) {
      setError(err instanceof Error ? err.message : "틀 상태를 변경하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page narrow">
      <header className="page-header">
        <div>
          <p className="eyebrow">틀 상세</p>
          <h1>{bed.displayCode}</h1>
        </div>
        <StatusPill kind="bed" status={bed.status} />
      </header>

      <section className="panel">
        <h2>현재 상태</h2>
        <dl className="info-grid">
          <dt>Zone</dt><dd>Zone {bed.zoneNumber}</dd>
          <dt>현재 관리그룹</dt><dd>{group ? group.displayCode : "없음"}</dd>
          <dt>활성 여부</dt><dd>{bed.isActive ? "활성" : "비활성"}</dd>
        </dl>
        {canManage && (
          <div className="bed-status-actions">
            <button type="button" className="secondary-button" disabled={saving || data.photosPending} onClick={() => void changePreparation(bed.id)}>
              {isPreparing ? "휴경으로 변경" : "준비중으로 변경"}
            </button>
            {isPreparing && <Link className="secondary-button" to={`/preparation?bedId=${encodeURIComponent(bed.id)}`}>준비작업 기록</Link>}
            <Link className="primary-button" to={`/groups/new?bedId=${bed.id}`}>재배 시작</Link>
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
      </section>

      <BedPreparationWork data={data} bedId={bed.id} />

      {(workLogs.length > 0 || workSchedules.length > 0) && <section className="panel">
        <div className="card-title-row">
          <h2>틀별 작업 및 일정</h2>
          {workSchedules.length > 0 && <Link className="text-link" to="/tasks">일정/작업 열기</Link>}
        </div>
        <div className="timeline">
          {workSchedules.map((item) => <p key={item.id}>{item.dueDate} · 예정 · {item.category}{item.content && ` · ${item.content}`}</p>)}
          {workLogs.map((item) => {
            const photos = photosForTarget(data.photos, { recordType: "WORK", recordId: item.id });
            return <article className="preparation-work-row" key={item.id}>
              <p>{item.workDate} · {item.workType}{item.content && ` · ${item.content}`}</p>
              {!data.photosPending && photos.length > 0 && <RecordPhotoGallery photos={photos} />}
            </article>;
          })}
        </div>
      </section>}

      <section className="panel">
        <h2>과거 소속 관리그룹</h2>
        <div className="timeline">
          {pastMemberships.map((membership) => {
            const pastGroup = data.managementGroups.find((item) => item.id === membership.managementGroupId);
            return <p key={membership.id}>{pastGroup?.displayCode ?? "관리그룹"}: {membership.addedAt.slice(0, 10)} 추가, {membership.removedAt?.slice(0, 10)} 제외</p>;
          })}
          {pastMemberships.length === 0 && <p className="empty-text">과거 소속 이력이 없습니다.</p>}
        </div>
      </section>

      <section className="panel">
        <h2>상태 변경 이력</h2>
        <div className="timeline">
          {histories.map((item) => <p key={item.id}>{item.changedAt.slice(0, 10)}: {item.changeDescription}</p>)}
          {histories.length === 0 && <p className="empty-text">상태 변경 이력이 없습니다.</p>}
        </div>
      </section>
    </div>
  );
}
