import { useState, type FormEvent } from "react";
import type { AppData, PreparationWorkLog } from "../../domain/entities/models";
import { photosForTarget } from "../../domain/services/photoRules";
import { preparationDate, validatePreparationWorkDate, type PreparationWorkTarget } from "../../domain/services/preparationWork";
import { PREPARATION_WORK_TYPES } from "../../domain/services/workTypes";
import { useGardenStore } from "../../stores/gardenStore";
import { PHOTO_ACCEPT, prepareRecordPhotos, validatePhotoFiles } from "../../utils/recordPhotos";
import { PendingPhotoList } from "../common/PhotoAttachmentButton";
import RecordPhotoGallery from "../common/RecordPhotoGallery";

export function PreparationWorkForm({ target, readOnly, onSaved, maxDate }: {
  target: PreparationWorkTarget | null;
  readOnly?: boolean;
  onSaved: () => void;
  maxDate?: string;
}) {
  const addPreparationWork = useGardenStore((state) => state.addPreparationWork);
  const [workDate, setWorkDate] = useState(() => maxDate ?? preparationDate());
  const [workTypes, setWorkTypes] = useState<string[]>([]);
  const [customType, setCustomType] = useState("");
  const [content, setContent] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedDate, setSavedDate] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || readOnly) return;
    const workType = [...new Set(PREPARATION_WORK_TYPES.filter((option) => workTypes.includes(option))
      .map((option) => option === "직접입력" ? customType.trim() : option).filter(Boolean))].join(", ");
    setError("");
    setSavedDate("");
    setSaving(true);
    try {
      if (!target) throw new Error("준비작업을 기록할 틀을 선택해 주세요.");
      validatePreparationWorkDate(workDate);
      if (!workType || (workTypes.includes("직접입력") && !customType.trim())) throw new Error("작업 종류를 선택하거나 입력해 주세요.");
      const photos = files.length ? await prepareRecordPhotos(files, { photoDate: workDate, description: "준비작업 사진" }) : [];
      await addPreparationWork(target, { workDate, workType, content }, photos);
      setWorkTypes([]);
      setCustomType("");
      setContent("");
      setFiles([]);
      setSavedDate(workDate);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "준비작업을 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="form-stack" noValidate onSubmit={(event) => void submit(event)}>
      <label>작업일 <input type="date" required max={maxDate ?? preparationDate()} value={workDate} onChange={(event) => setWorkDate(event.target.value)} disabled={readOnly || saving} /></label>
      <fieldset className="preparation-choices" disabled={readOnly || saving}>
        <legend>작업 종류</legend>
        <div className="preparation-choice-list">
          {PREPARATION_WORK_TYPES.map((option) => <label key={option}>
            <input type="checkbox" checked={workTypes.includes(option)} onChange={(event) => {
              setWorkTypes(event.target.checked ? [...workTypes, option] : workTypes.filter((value) => value !== option));
            }} />{option}
          </label>)}
        </div>
      </fieldset>
      {workTypes.includes("직접입력") && <label>작업 종류 직접 입력 <input required value={customType} onChange={(event) => setCustomType(event.target.value)} disabled={readOnly || saving} /></label>}
      <label>작업내용 <textarea rows={3} value={content} onChange={(event) => setContent(event.target.value)} disabled={readOnly || saving} /></label>
      <label>준비작업 사진 ({files.length}/3, 선택)
        <input type="file" multiple accept={PHOTO_ACCEPT} disabled={readOnly || saving} onChange={(event) => {
          const selected = [...(event.target.files ?? [])];
          event.target.value = "";
          if (!selected.length) return;
          try {
            validatePhotoFiles([...files, ...selected]);
            setFiles([...files, ...selected]);
            setError("");
          } catch (err) {
            setError(err instanceof Error ? err.message : "사진을 선택하지 못했습니다.");
          }
        }} />
      </label>
      {files.length > 0 && <PendingPhotoList files={files} onChange={setFiles} disabled={readOnly || saving} />}
      {readOnly && <p className="form-error">기존 사진을 불러온 뒤 저장할 수 있습니다.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {savedDate && <p role="status">{savedDate} 준비작업을 저장했습니다.</p>}
      <button className="primary-button" type="submit" disabled={readOnly || saving}>{saving ? "저장 중…" : "준비작업 저장"}</button>
    </form>
  );
}

type WorkTarget = PreparationWorkLog["targets"][number];

function PreparationWorkList({ data, targetLabel, editable }: {
  data: AppData;
  targetLabel: (target: WorkTarget) => string | undefined;
  editable?: boolean;
}) {
  const deletePhoto = useGardenStore((state) => state.deletePhoto);
  const [error, setError] = useState("");
  const rows = (data.preparationWorkLogs ?? []).map((log) => ({
    log, labels: log.targets.map(targetLabel).filter((label): label is string => label !== undefined)
  })).filter((entry) => entry.labels.length)
    .sort((a, b) => b.log.workDate.localeCompare(a.log.workDate) || b.log.createdAt.localeCompare(a.log.createdAt));
  const canEditPhotos = editable && !data.photosPending;

  async function removePhoto(photoId: string, shared: boolean) {
    if (!window.confirm(shared ? "이 사진을 삭제하면 같은 작업이 기록된 모든 틀에서 사라집니다. 삭제할까요?" : "이 사진을 삭제할까요?")) return;
    setError("");
    try {
      await deletePhoto(photoId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "사진을 삭제하지 못했습니다.");
    }
  }

  if (!rows.length) return <p className="empty-text">기록된 준비작업이 없습니다.</p>;
  return (
    <div className="timeline">
      {error && <p className="form-error" role="alert">{error}</p>}
      {rows.map(({ log, labels }) => {
        const target = { recordType: "PREPARATION" as const, recordId: log.id };
        const photos = photosForTarget(data.photos, target);
        return <article className="preparation-work-row" key={log.id}>
          <p>{log.workDate} · <strong>{log.workType}</strong> · {labels.join(", ")}</p>
          {log.content && <p className="preparation-work-content">{log.content}</p>}
          {log.targets.length > 1 && (photos.length > 0 || canEditPhotos) && <small>선택한 틀의 공동 작업 사진</small>}
          {!data.photosPending && (photos.length > 0 || canEditPhotos) && <RecordPhotoGallery photos={photos}
            target={canEditPhotos ? target : undefined}
            onDeletePhoto={canEditPhotos ? (id) => void removePhoto(id, log.targets.length > 1) : undefined} />}
        </article>;
      })}
    </div>
  );
}

export function BedPreparationWork({ data, bedId }: { data: AppData; bedId: string }) {
  return <section className="panel">
    <h2>준비작업 이력</h2>
    <PreparationWorkList data={data} editable targetLabel={(target) => {
      if (target.bedId !== bedId) return undefined;
      if (!target.membershipId) return "다음 관리에 연결 예정";
      const membership = data.memberships.find((item) => item.id === target.membershipId);
      const group = data.managementGroups.find((item) => item.id === membership?.managementGroupId);
      return group && membership ? `${group.displayCode} (${preparationDate(new Date(membership.addedAt))} 편입)` : "삭제된 관리표의 준비작업";
    }} />
  </section>;
}

export function SheetPreparationWork({ data, groupId }: { data: AppData; groupId: string }) {
  const [showForm, setShowForm] = useState(false);
  const [membershipIds, setMembershipIds] = useState<string[]>([]);
  const beds = new Map(data.beds.map((bed) => [bed.id, bed.displayCode]));
  const memberships = data.memberships.filter((item) => item.managementGroupId === groupId && beds.has(item.bedId))
    .sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  const selected = memberships.filter((item) => membershipIds.includes(item.id));
  const earliest = selected[0];
  const labels = new Map<string, string>();
  for (const membership of memberships) {
    const sessions = memberships.filter((item) => item.bedId === membership.bedId);
    const session = sessions.length > 1 ? ` ${sessions.indexOf(membership) + 1}차` : "";
    labels.set(membership.id, `${beds.get(membership.bedId)}${session} (${preparationDate(new Date(membership.addedAt))} 편입)`);
  }

  return <section className="panel">
    <div className="card-title-row">
      <h2>틀별 준비작업</h2>
      {memberships.length > 0 && <button className="secondary-button" type="button" aria-expanded={showForm}
        disabled={data.photosPending} onClick={() => setShowForm(!showForm)}>{showForm ? "보완 닫기" : "누락 준비작업 추가"}</button>}
    </div>
    {showForm && <div className="form-stack">
      <fieldset className="preparation-choices" disabled={data.photosPending}>
        <legend>기록을 보완할 틀 편입 이력</legend>
        <div className="preparation-choice-list">
          {memberships.map((membership) => <label key={membership.id}>
            <input type="checkbox" checked={membershipIds.includes(membership.id)} onChange={(event) => {
              const otherBeds = selected.filter((item) => item.bedId !== membership.bedId).map((item) => item.id);
              setMembershipIds(event.target.checked ? [...otherBeds, membership.id] : otherBeds);
            }} />{labels.get(membership.id)}
          </label>)}
        </div>
      </fieldset>
      {earliest && <PreparationWorkForm target={selected.length === membershipIds.length ? { membershipIds, groupId } : null}
        maxDate={preparationDate(new Date(earliest.addedAt))} readOnly={data.photosPending}
        onSaved={() => { setShowForm(false); setMembershipIds([]); }} />}
    </div>}
    <PreparationWorkList data={data} targetLabel={(target) => target.membershipId ? labels.get(target.membershipId) : undefined} />
  </section>;
}
