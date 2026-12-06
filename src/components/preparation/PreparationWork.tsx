import { useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { AppData, PreparationWorkLog } from "../../domain/entities/models";
import { photosForTarget } from "../../domain/services/photoRules";
import { preparationDate, validatePreparationWorkDate, type PreparationWorkTarget } from "../../domain/services/preparationWork";
import { getBedLabelsByIds } from "../../domain/services/selectors";
import { WORK_TYPE_OPTIONS } from "../../domain/services/workTypes";
import { useGardenStore } from "../../stores/gardenStore";
import { PHOTO_ACCEPT, prepareRecordPhotos, validatePhotoFiles } from "../../utils/recordPhotos";
import { PendingPhotoList } from "../common/PhotoAttachmentButton";
import RecordPhotoGallery from "../common/RecordPhotoGallery";
import WorkTypeOptions from "../common/WorkTypeOptions";

type PreparationWorkFormProps = {
  readOnly?: boolean;
  onSaved: () => void;
  maxDate?: string;
} & ({ target: PreparationWorkTarget | null; record?: never; onCancel?: never }
  | { record: PreparationWorkLog; target?: never; onCancel: () => void });

export function PreparationWorkForm({ target, record, readOnly, onSaved, onCancel, maxDate }: PreparationWorkFormProps) {
  const addPreparationWork = useGardenStore((state) => state.addPreparationWork);
  const updatePreparationWork = useGardenStore((state) => state.updatePreparationWork);
  const savedTypes = record?.workType.split(", ") ?? [];
  const customTypes = savedTypes.filter((option) => option === "직접입력" || !WORK_TYPE_OPTIONS.includes(option));
  const [workTypes, setWorkTypes] = useState(() => WORK_TYPE_OPTIONS.filter((option) => option === "직접입력" ? customTypes.length > 0 : savedTypes.includes(option)));
  const [customType, setCustomType] = useState(() => customTypes.join(", "));
  const [typeEdited, setTypeEdited] = useState(false);
  const [content, setContent] = useState(record?.content ?? "");
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedDate, setSavedDate] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || readOnly) return;
    const workDate = String(new FormData(event.currentTarget).get("workDate") ?? "");
    const chosenTypes = [...new Set(WORK_TYPE_OPTIONS.filter((option) => workTypes.includes(option))
      .map((option) => option === "직접입력" ? customType.trim() : option).filter(Boolean))].join(", ");
    const workType = record && !typeEdited ? record.workType : chosenTypes;
    setError("");
    setSavedDate("");
    setSaving(true);
    try {
      if (!target && !record) throw new Error("준비작업을 기록할 틀을 선택해 주세요.");
      validatePreparationWorkDate(workDate);
      if (!workType || (workTypes.includes("직접입력") && !customType.trim())) throw new Error("작업 종류를 선택하거나 입력해 주세요.");
      if (record) {
        await updatePreparationWork(record.id, { workDate, workType, content });
      } else if (target) {
        const photos = files.length ? await prepareRecordPhotos(files, { photoDate: workDate, description: "준비작업 사진" }) : [];
        await addPreparationWork(target, { workDate, workType, content }, photos);
        setWorkTypes([]);
        setCustomType("");
        setContent("");
        setFiles([]);
        setSavedDate(workDate);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "준비작업을 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="form-stack" noValidate onSubmit={(event) => void submit(event)}>
      <label>작업일 <input type="date" name="workDate" required max={maxDate ?? preparationDate()} defaultValue={record?.workDate ?? maxDate ?? preparationDate()} disabled={readOnly || saving} /></label>
      <fieldset className="work-type-fieldset" disabled={readOnly || saving}>
        <legend>작업 종류</legend>
        <WorkTypeOptions selected={workTypes} onChange={(values) => { setWorkTypes(values); setTypeEdited(true); }} />
      </fieldset>
      {workTypes.includes("직접입력") && <label>작업 종류 직접 입력 <input required value={customType} onChange={(event) => { setCustomType(event.target.value); setTypeEdited(true); }} disabled={readOnly || saving} /></label>}
      <label>작업내용 <textarea rows={3} value={content} onChange={(event) => setContent(event.target.value)} disabled={readOnly || saving} /></label>
      {!record && <label>준비작업 사진 ({files.length}/3, 선택)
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
      </label>}
      {files.length > 0 && <PendingPhotoList files={files} onChange={setFiles} disabled={readOnly || saving} />}
      {readOnly && <p className="form-error">기존 사진을 불러온 뒤 저장할 수 있습니다.</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {savedDate && <p role="status">{savedDate} 준비작업을 저장했습니다.</p>}
      <div className="button-row">
        <button className={record ? "primary-button" : "primary-button wide"} type="submit" disabled={readOnly || saving}>{saving ? "저장 중…" : record ? "수정 저장" : "준비작업 저장"}</button>
        {onCancel && <button className="secondary-button" type="button" disabled={saving} onClick={onCancel}>취소</button>}
      </div>
    </form>
  );
}

type WorkTarget = PreparationWorkLog["targets"][number];

function PreparationWorkList({ data, targetLabel }: {
  data: AppData;
  targetLabel: (target: WorkTarget) => string | undefined;
}) {
  const deletePhoto = useGardenStore((state) => state.deletePhoto);
  const deletePreparationWork = useGardenStore((state) => state.deletePreparationWork);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const rows = (data.preparationWorkLogs ?? []).map((log) => ({
    log, labels: log.targets.map(targetLabel).filter((label): label is string => label !== undefined)
  })).filter((entry) => entry.labels.length)
    .sort((a, b) => b.log.workDate.localeCompare(a.log.workDate) || b.log.createdAt.localeCompare(a.log.createdAt));
  const editing = rows.find(({ log }) => log.id === editingId)?.log;
  const canEdit = !data.photosPending;

  function affectedBeds(log: PreparationWorkLog): string {
    return getBedLabelsByIds(data, log.targets.map((target) => target.bedId));
  }

  async function removeRecord(log: PreparationWorkLog) {
    if (deletingId || !window.confirm(`틀 ${affectedBeds(log)}의 준비작업 기록과 첨부 사진을 삭제할까요?`)) return;
    setError("");
    setDeletingId(log.id);
    try {
      await deletePreparationWork(log.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "준비작업을 삭제하지 못했습니다.");
    } finally {
      setDeletingId(null);
    }
  }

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
          <div className="preparation-work-heading">
            <p>{log.workDate} · <strong>{log.workType}</strong> · {labels.join(", ")}</p>
            {canEdit && <div className="preparation-work-actions">
              <button className="secondary-button" type="button" disabled={Boolean(deletingId)} onClick={() => { setError(""); setEditingId(log.id); }}>수정</button>
              <button className="danger-button" type="button" disabled={Boolean(deletingId)} onClick={() => void removeRecord(log)}>삭제</button>
            </div>}
          </div>
          {log.content && <p className="preparation-work-content">{log.content}</p>}
          {log.targets.length > 1 && photos.length > 0 && <small>선택한 틀의 공동 작업 사진</small>}
          {canEdit && <RecordPhotoGallery photos={photos} target={target} onDeletePhoto={(id) => void removePhoto(id, log.targets.length > 1)} />}
        </article>;
      })}
      {editing && createPortal(<div className="modal-backdrop record-edit-backdrop">
        <section className="modal-panel decision-modal" role="dialog" aria-modal="true" aria-label="준비작업 수정">
          <h2>준비작업 수정</h2>
          <p>수정한 내용이 틀 {affectedBeds(editing)}의 이력에 반영됩니다.</p>
          <PreparationWorkForm key={editing.id} record={editing} readOnly={!canEdit}
            onSaved={() => setEditingId(null)} onCancel={() => setEditingId(null)} />
        </section>
      </div>, document.body)}
    </div>
  );
}

export function BedPreparationWork({ data, bedId }: { data: AppData; bedId: string }) {
  return <section className="panel">
    <h2>준비작업 이력</h2>
    <PreparationWorkList data={data} targetLabel={(target) => {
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
