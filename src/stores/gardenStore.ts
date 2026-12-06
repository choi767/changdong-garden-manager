import { create } from "zustand";
import type { AppData, Bed, HarvestRecord, ManagementGroup, ManagementGroupBedMembership, ManagementSheet, ManagementSheetPlant, MaterialUsage, ObservationMemo, PestRecord, Photo, Plant, PlantImage, PreparationWorkLog, ScheduleReminder, SheetEvaluation, StatusHistory, WorkLog } from "../domain/entities/models";
import { bedStatusLabel } from "../domain/enums/status";
import { createGardenRepository } from "../infrastructure/repositories/gardenRepositoryFactory";
import { readStoredSnapshot, writeSnapshot } from "../infrastructure/database/gardenDb";
import { createInitialData } from "../domain/services/seedData";
import { assertPhotoLimit, getPlantImages, plantImageFields, photosForTarget, type PhotoTarget } from "../domain/services/photoRules";
import { ensureZone6 } from "../domain/services/zone6";
import { zone3BedNumbers, zone3MapLayout } from "../domain/services/zone3";
import { getActiveGroupForBed, getCurrentMemberships, getNextGroupNumber, isBedAvailable, validateAddBedsToGroup, validateGroupBedSelection, validateRemoveBedsFromGroup } from "../domain/services/groupRules";
import { normalizePlantName, validateAddSheetPlant, validateNewPlantName } from "../domain/services/plantRules";
import { makeId, nowIso, todayIsoDate } from "../utils/id";
import { withTimeout } from "../utils/withTimeout";
import { makeRecordPatch, type EditableRecordKind } from "../domain/services/recordEditing";
import { linkPreparationWork, preparationTargets, validatePreparationWorkEditDate, type PreparationWorkTarget } from "../domain/services/preparationWork";
import { getWorkBedTargets } from "../domain/services/selectors";

const repository = createGardenRepository();
let unsubscribeRemoteData: (() => void) | null = null;
let loadingData: Promise<void> | null = null;
let pendingMutation: Promise<void> = Promise.resolve();

interface RequiredBedSpec {
  bedNumber: number;
  displayCode?: string;
}

const requiredBedSpecsByZone: Record<number, RequiredBedSpec[]> = {
  2: [
    ...Array.from({ length: 43 }, (_, index) => ({ bedNumber: index + 1 })),
    { bedNumber: 431, displayCode: "2-43-a" },
    { bedNumber: 432, displayCode: "2-43-b" },
    { bedNumber: 433, displayCode: "2-43-c" },
    { bedNumber: 434, displayCode: "2-43-d" },
    ...Array.from({ length: 6 }, (_, index) => ({ bedNumber: 44 + index }))
  ],
  3: zone3BedNumbers.map((bedNumber) => ({ bedNumber })),
  4: Array.from({ length: 12 }, (_, index) => ({ bedNumber: index + 1 }))
};

type PlantFormInput = Pick<
  Plant,
  | "name"
  | "category"
  | "plantingPeriod"
  | "seedlingPlantingPeriod"
  | "harvestPeriod"
  | "floweringPeriod"
  | "flowerColor"
  | "plantHeight"
  | "isVine"
  | "compoundFertilizer"
  | "oilCakeFertilizer"
  | "specializedFertilizer"
  | "topDressing"
  | "watering"
  | "sunlight"
  | "notes"
  | "additionalImages"
  | "imageDataUrl"
  | "imageMimeType"
  | "imageFileSize"
  | "author"
>;

type SheetPlantFormInput = Pick<
  ManagementSheetPlant,
  "plantedDate" | "plantingMethod" | "expectedHarvestPeriod" | "finalHarvestDate" | "cultivationStatus" | "notes"
>;

type ScheduleReminderInput = Pick<ScheduleReminder, "managementSheetId" | "managementSheetPlantId" | "dueDate" | "category" | "content">;
type ObservationMemoInput = Pick<ObservationMemo, "managementSheetId" | "managementSheetPlantId" | "observedDate" | "content">;
type PestRecordInput = Pick<PestRecord, "managementSheetId" | "managementSheetPlantId" | "detectedDate" | "pestType" | "severity" | "symptom" | "action">;
type PhotoInput = { managementSheetId: string } & Pick<Photo, "managementSheetPlantId" | "imageBlob" | "thumbnailBlob" | "mimeType" | "fileSize" | "description" | "photoDate"> & Partial<Pick<Photo, "recordType" | "recordId" | "albumId">>;
type AttachedPhotoInput = Omit<PhotoInput, "managementSheetId" | "managementSheetPlantId" | "recordType" | "recordId">;
type PreparationWorkInput = Pick<PreparationWorkLog, "workDate" | "workType" | "content">;
type BedWorkInput = Pick<WorkLog, "workType" | "content"> & {
  dates: { date: string; scheduled: boolean }[];
  sourceSheetId: string;
  sourcePlantId: string | null;
};
type MaterialUsageInput = Pick<MaterialUsage, "managementSheetId" | "usedDate" | "itemName" | "quantity" | "unit" | "cost" | "memo">;
type SheetEvaluationInput = Pick<SheetEvaluation, "managementSheetId" | "rating" | "summary" | "improvement" | "evaluatedAt">;

interface Notice {
  type: "success" | "error" | "info";
  message: string;
}

interface GardenState {
  updateSheetRecord: (kind: EditableRecordKind, recordId: string, values: Record<string, string>) => Promise<void>;
  data: AppData | null;
  notice: Notice | null;
  loading: boolean;
  loadError: string | null;
  load: () => Promise<void>;
  clearNotice: () => void;
  setBedPreparation: (bedId: string, preparing: boolean) => Promise<void>;
  addPreparationWork: (target: PreparationWorkTarget, input: PreparationWorkInput, photos: AttachedPhotoInput[]) => Promise<void>;
  updatePreparationWork: (recordId: string, input: PreparationWorkInput) => Promise<void>;
  deletePreparationWork: (recordId: string) => Promise<void>;
  createGroup: (bedIds: string[], startDate: string) => Promise<ManagementSheet>;
  addBedsToGroup: (groupId: string, bedIds: string[]) => Promise<void>;
  removeBedsFromGroup: (groupId: string, bedIds: string[]) => Promise<void>;
  updateManagementBasicInfo: (sheetId: string, input: Pick<ManagementSheet, "startDate" | "endDate">) => Promise<void>;
  closeManagement: (sheetId: string, endDate: string) => Promise<void>;
  deleteManagement: (sheetId: string) => Promise<void>;
  restoreManagement: (sheetId: string) => Promise<void>;
  addPlant: (input: PlantFormInput) => Promise<void>;
  updatePlant: (plantId: string, input: PlantFormInput) => Promise<void>;
  appendPlantImages: (plantId: string, images: PlantImage[]) => Promise<void>;
  deletePlantImage: (plantId: string, imageDataUrl: string) => Promise<void>;
  deletePlant: (plantId: string) => Promise<void>;
  replacePlants: (plants: Plant[]) => Promise<void>;
  mergePlants: (plants: Plant[]) => Promise<void>;
  addPlantToSheet: (sheetId: string, plantId: string) => Promise<void>;
  addPlantToSheetWithCultivation: (sheetId: string, plantId: string, input: SheetPlantFormInput) => Promise<void>;
  updateSheetPlant: (sheetPlantId: string, input: SheetPlantFormInput) => Promise<void>;
  stopSheetPlant: (sheetPlantId: string) => Promise<void>;
  addWorkLog: (input: Pick<WorkLog, "managementSheetId" | "managementSheetPlantId" | "workDate" | "workType" | "content" | "author">, photo?: AttachedPhotoInput | AttachedPhotoInput[]) => Promise<WorkLog>;
  deleteWorkLog: (workLogId: string) => Promise<void>;
  addZoneWorkLog: (zoneId: string, workDate: string, workType: string, content: string, photo?: AttachedPhotoInput | AttachedPhotoInput[]) => Promise<WorkLog[]>;
  addWorkForBeds: (zoneId: string, bedIds: string[], input: BedWorkInput, photos?: AttachedPhotoInput[]) => Promise<void>;
  addHarvestRecord: (input: Pick<HarvestRecord, "managementSheetId" | "managementSheetPlantId" | "harvestDate" | "quantity" | "unit" | "quality" | "notes">, photo?: AttachedPhotoInput | AttachedPhotoInput[]) => Promise<HarvestRecord>;
  deleteHarvestRecord: (harvestRecordId: string) => Promise<void>;
  addPhoto: (input: PhotoInput) => Promise<Photo>;
  addPhotos: (inputs: PhotoInput[]) => Promise<Photo[]>;
  appendRecordPhotos: (target: PhotoTarget, photos: AttachedPhotoInput[]) => Promise<void>;
  deletePhoto: (photoId: string) => Promise<void>;
  addScheduleReminder: (input: ScheduleReminderInput) => Promise<void>;
  addZoneScheduleReminder: (zoneId: string, dueDate: string, category: string, content: string) => Promise<void>;
  completeScheduleReminder: (reminderId: string, scope?: "single" | "batch") => Promise<void>;
  toggleScheduleReminder: (reminderId: string) => Promise<void>;
  deleteScheduleReminder: (reminderId: string, scope?: "single" | "batch") => Promise<void>;
  addObservationMemo: (input: ObservationMemoInput, photo?: AttachedPhotoInput | AttachedPhotoInput[]) => Promise<ObservationMemo>;
  deleteObservationMemo: (memoId: string) => Promise<void>;
  addPestRecord: (input: PestRecordInput, photo?: AttachedPhotoInput | AttachedPhotoInput[]) => Promise<PestRecord>;
  deletePestRecord: (pestRecordId: string) => Promise<void>;
  addMaterialUsage: (input: MaterialUsageInput) => Promise<void>;
  deleteMaterialUsage: (materialUsageId: string) => Promise<void>;
  upsertSheetEvaluation: (input: SheetEvaluationInput) => Promise<void>;
  updateBedLayout: (bedId: string, patch: Partial<Pick<Bed, "positionX" | "positionY" | "width" | "height" | "rotation">>) => Promise<void>;
  resetData: () => Promise<void>;
  deleteAllPlants: () => Promise<void>;
  exportJson: () => Promise<string>;
  importJson: (json: string) => Promise<void>;
}

function withDefaults(data: AppData): AppData {
  data = ensureZone6(data);
  const beds = [...data.beds];
  const plants = (data.plants ?? []).map((plant) => ({
    ...plant,
    category: plant.category ?? "CROP",
    seedlingPlantingPeriod: plant.seedlingPlantingPeriod ?? "",
    floweringPeriod: plant.floweringPeriod ?? "",
    flowerColor: plant.flowerColor ?? "",
    plantHeight: plant.plantHeight ?? "",
    isVine: plant.isVine ?? false,
    imageDataUrl: plant.imageDataUrl ?? "",
    imageMimeType: plant.imageMimeType ?? "",
    imageFileSize: plant.imageFileSize ?? 0
  }));
  for (const [zoneNumberText, requiredSpecs] of Object.entries(requiredBedSpecsByZone)) {
    const zoneNumber = Number(zoneNumberText);
    const zone = data.zones.find((item) => item.zoneNumber === zoneNumber);
    if (!zone) continue;
    for (const spec of requiredSpecs) {
      const displayCode = spec.displayCode ?? `${zoneNumber}-${spec.bedNumber}`;
      if (beds.some((bed) => bed.zoneNumber === zoneNumber && (bed.bedNumber === spec.bedNumber || bed.displayCode === displayCode))) continue;
      const timestamp = nowIso();
      const position = zoneNumber === 3 ? zone3MapLayout[spec.bedNumber] : undefined;
      beds.push({
        id: `bed_${zoneNumber}_${spec.bedNumber}`,
        zoneId: zone.id,
        zoneNumber,
        bedNumber: spec.bedNumber,
        displayCode,
        status: "FALLOW",
        positionX: position?.left ?? 0,
        positionY: position?.top ?? 0,
        width: position?.width ?? 0,
        height: position?.height ?? 0,
        rotation: 0,
        zIndex: spec.bedNumber,
        isActive: true,
        createdAt: timestamp,
        updatedAt: timestamp
      });
    }
  }
  return {
    ...data,
    beds,
    plants,
    preparationWorkLogs: data.preparationWorkLogs ?? [],
    photos: (data.photos ?? []).map((photo) => ({ ...photo, recordType: photo.recordType ?? null, recordId: photo.recordId ?? null })),
    scheduleReminders: (data.scheduleReminders ?? []).map((item) => ({ ...item, batchId: item.batchId ?? null })),
    observationMemos: data.observationMemos ?? [],
    pestRecords: data.pestRecords ?? [],
    materialUsages: data.materialUsages ?? [],
    sheetEvaluations: data.sheetEvaluations ?? []
  };
}

function cloneData(data: AppData): AppData {
  const normalized = withDefaults(data);
  return {
    ...normalized,
    zones: [...normalized.zones],
    beds: [...normalized.beds],
    managementGroups: [...normalized.managementGroups],
    memberships: [...normalized.memberships],
    plants: [...normalized.plants],
    managementSheets: [...normalized.managementSheets],
    sheetPlants: [...normalized.sheetPlants],
    workLogs: [...normalized.workLogs],
    harvestRecords: [...normalized.harvestRecords],
    photos: [...normalized.photos],
    scheduleReminders: [...normalized.scheduleReminders],
    observationMemos: [...normalized.observationMemos],
    pestRecords: [...normalized.pestRecords],
    materialUsages: [...normalized.materialUsages],
    sheetEvaluations: [...normalized.sheetEvaluations],
    statusHistories: [...normalized.statusHistories],
    appSettings: [...normalized.appSettings],
    backgroundImages: [...normalized.backgroundImages]
  };
}

function history(targetType: StatusHistory["targetType"], targetId: string, previousStatus: string, newStatus: string, description: string, reason = "", author = "사용자"): StatusHistory {
  return {
    id: makeId("history"),
    targetType,
    targetId,
    changedAt: nowIso(),
    previousStatus,
    newStatus,
    changeDescription: description,
    reason,
    author
  };
}

async function persist(set: (partial: Partial<GardenState>) => void, data: AppData, message: string): Promise<void> {
  await repository.save(data);
  void writeSnapshot(data);
  set({ data, notice: { type: "success", message } });
}

function isCloudConflict(error: unknown): boolean {
  return error instanceof Error && error.name === "CloudConflictError";
}

function persistMutation<T>(
  set: (partial: Partial<GardenState>) => void,
  getData: () => AppData | null,
  message: string | ((result: T) => string),
  mutate: (data: AppData) => T
): Promise<T> {
  const request = pendingMutation.then(async () => {
    const data = requireData(getData());
    const result = mutate(data);
    try {
      await persist(set, data, typeof message === "string" ? message : message(result));
      return result;
    } catch (error) {
      if (!isCloudConflict(error)) throw error;
    }

    const freshData = cloneData(withDefaults(await repository.load()));
    const retryResult = mutate(freshData);
    await persist(set, freshData, typeof message === "string" ? message : message(retryResult));
    return retryResult;
  });
  pendingMutation = request.then(() => undefined, () => undefined);
  return request;
}

function requireData(data: AppData | null): AppData {
  if (!data) throw new Error("데이터를 불러오는 중입니다.");
  if (data.photosPending) throw new Error("현재 조회만 가능합니다. 사진을 다시 불러온 뒤 수정해 주세요.");
  return cloneData(data);
}

function attachedPhotos(input?: AttachedPhotoInput | AttachedPhotoInput[]): AttachedPhotoInput[] {
  const photos = input ? (Array.isArray(input) ? input : [input]) : [];
  if (photos.length) assertPhotoLimit(0, photos.length);
  return photos;
}

function makeAttachedPhoto(
  input: AttachedPhotoInput,
  managementSheetId: string | null,
  managementSheetPlantId: string | null,
  recordType: NonNullable<Photo["recordType"]>,
  recordId: string
): Photo {
  return {
    ...input,
    id: makeId("photo"),
    managementSheetId,
    managementSheetPlantId,
    recordType,
    recordId,
    createdAt: nowIso()
  };
}

function addMemberships(data: AppData, group: ManagementGroup, beds: Bed[], timestamp: string, addedReason: string, description: string): void {
  const memberships: ManagementGroupBedMembership[] = beds.map((bed) => ({
    id: makeId("membership"),
    managementGroupId: group.id,
    bedId: bed.id,
    addedAt: timestamp,
    removedAt: null,
    isCurrent: true,
    addedReason,
    removedReason: "",
    author: "사용자",
    createdAt: timestamp,
    updatedAt: timestamp
  }));
  data.memberships.push(...memberships);
  linkPreparationWork(data, memberships);
  for (const bed of beds) data.statusHistories.push(history("BED", bed.id, bed.status, "ACTIVE", description));
  const ids = new Set(beds.map((bed) => bed.id));
  data.beds = data.beds.map((bed) => ids.has(bed.id) ? { ...bed, status: "ACTIVE", updatedAt: timestamp } : bed);
}

function releaseMemberships(data: AppData, memberships: ManagementGroupBedMembership[], timestamp: string, reason: string, description: string): void {
  const membershipIds = new Set(memberships.map((membership) => membership.id));
  const bedIds = new Set(memberships.map((membership) => membership.bedId));
  data.memberships = data.memberships.map((membership) => membershipIds.has(membership.id)
    ? { ...membership, isCurrent: false, removedAt: timestamp, removedReason: reason, updatedAt: timestamp }
    : membership);
  data.beds = data.beds.map((bed) => {
    if (!bedIds.has(bed.id)) return bed;
    data.statusHistories.push(history("BED", bed.id, bed.status, "FALLOW", description));
    return { ...bed, status: "FALLOW", updatedAt: timestamp };
  });
}

export const useGardenStore = create<GardenState>((set, get) => ({
  async updateSheetRecord(kind, recordId, values) {
    await persistMutation(set, () => get().data, "기록을 수정했습니다.", (data) => {
      const records = data[kind];
      const index = records.findIndex((item) => item.id === recordId);
      const original = records[index];
      if (!original?.managementSheetId) throw new Error("수정할 기록을 찾을 수 없습니다.");
      const patch = makeRecordPatch(data, kind, original.managementSheetId, values);
      const work = kind === "workLogs" ? data.workLogs.find((item) => item.id === recordId) : null;
      if (work?.batchId) {
        // Plant links belong to each sheet; only shared work fields span the batch.
        const sharedPatch = {
          workDate: String(patch.workDate), workType: String(patch.workType),
          content: String(patch.content), author: String(patch.author)
        };
        const timestamp = nowIso();
        data.workLogs = data.workLogs.map((item) => item.batchId === work.batchId
          ? { ...item, ...sharedPatch, updatedAt: timestamp } : item);
        return;
      }
      // Replace objects so a failed save cannot change the currently displayed data.
      Object.assign(records, { [index]: { ...original, ...patch, ...(kind === "photos" ? {} : { updatedAt: nowIso() }) } });
      const recordType = kind === "workLogs" ? "WORK" : kind === "observationMemos" ? "OBSERVATION"
        : kind === "pestRecords" ? "PEST" : kind === "harvestRecords" ? "HARVEST" : null;
      if (recordType) {
        data.photos = data.photos.map((photo) => photo.recordType === recordType && photo.recordId === recordId
          ? { ...photo, managementSheetPlantId: patch.managementSheetPlantId as string | null } : photo);
      }
    });
  },
  data: null,
  notice: null,
  loading: false,
  loadError: null,

  async load() {
    if (loadingData) return loadingData;
    loadingData = (async () => {
      let active = true;
      set({ loading: true, loadError: null, notice: null });
      if (!get().data) {
        try {
          const cachedData = await withTimeout(readStoredSnapshot(), 1500, "로컬 캐시 읽기 시간 초과");
          if (cachedData) {
            set({ data: withDefaults(cachedData) });
          }
        } catch {
          // A missing or blocked local cache should not delay the cloud load.
        }
      }
      try {
        const cachedData = get().data;
        const data = await withTimeout(repository.load((preview) => {
          if (active) set({ data: withDefaults(preview) });
        }, cachedData && !cachedData.photosPending ? cachedData : undefined), 110_000, "데이터를 불러오는 시간이 초과되었습니다. 연결을 확인한 뒤 다시 시도해 주세요.");
        let normalized = withDefaults(data);
        if (normalized.beds.length !== data.beds.length) {
          try {
            await repository.save(normalized);
          } catch (error) {
            if (!isCloudConflict(error)) throw error;
            const latest = await repository.load(undefined, data);
            normalized = withDefaults(latest);
            if (normalized.beds.length !== latest.beds.length) await repository.save(normalized);
          }
        }
        void writeSnapshot(normalized).catch((error) => console.warn("Local cache write failed", error));
        if (!unsubscribeRemoteData && repository.subscribe) {
          unsubscribeRemoteData = repository.subscribe((remoteData) => {
            const normalizedRemoteData = withDefaults(remoteData);
            void writeSnapshot(normalizedRemoteData).catch((error) => console.warn("Local cache write failed", error));
            set({
              data: normalizedRemoteData,
              notice: { type: "info", message: "다른 사용자의 변경사항을 반영했습니다." }
            });
          });
        }
        set({ data: normalized, loading: false, notice: null });
      } catch (error) {
        const message = error instanceof Error ? error.message : "데이터를 불러오지 못했습니다.";
        set({ loading: false, loadError: message });
      } finally {
        active = false;
      }
    })();
    try { await loadingData; } finally { loadingData = null; }
  },

  clearNotice() {
    set({ notice: null });
  },

  async setBedPreparation(bedId, preparing) {
    const status = preparing ? "PREPARING" : "FALLOW";
    const message = `${bedStatusLabel[status]} 상태로 변경했습니다.`;
    await persistMutation(set, () => get().data, message, (data) => {
      const index = data.beds.findIndex((bed) => bed.id === bedId);
      const bed = data.beds[index];
      if (!bed) throw new Error("존재하지 않는 틀입니다.");
      if (!isBedAvailable(bed) || getActiveGroupForBed(data, bedId)) {
        throw new Error("휴경 또는 준비중인 틀만 상태를 바꿀 수 있습니다.");
      }
      if (bed.status === status) return;
      data.beds[index] = { ...bed, status, updatedAt: nowIso() };
      data.statusHistories.push(history("BED", bedId, bed.status, status, message));
    });
  },

  async addPreparationWork(target, input, photos) {
    await persistMutation(set, () => get().data, "준비작업을 저장했습니다.", (data) => {
      const workType = input.workType.trim();
      if (!workType) throw new Error("작업 종류를 선택하거나 입력해 주세요.");
      const targets = preparationTargets(data, target, input.workDate);
      const id = makeId("preparation");
      const attachments = attachedPhotos(photos);
      data.preparationWorkLogs = [...(data.preparationWorkLogs ?? []), {
        id, targets, workType, workDate: input.workDate, content: input.content.trim(), createdAt: nowIso()
      }];
      for (const photo of attachments) data.photos.push(makeAttachedPhoto(photo, null, null, "PREPARATION", id));
    });
  },

  async updatePreparationWork(recordId, input) {
    await persistMutation(set, () => get().data, "준비작업을 수정했습니다.", (data) => {
      const records = [...(data.preparationWorkLogs ?? [])];
      const index = records.findIndex((item) => item.id === recordId);
      const record = records[index];
      if (!record) throw new Error("수정할 준비작업을 찾을 수 없습니다.");
      const workType = input.workType.trim();
      if (!workType) throw new Error("작업 종류를 선택하거나 입력해 주세요.");
      validatePreparationWorkEditDate(data, record, input.workDate);
      records[index] = { ...record, workDate: input.workDate, workType, content: input.content.trim() };
      data.preparationWorkLogs = records;
    });
  },

  async deletePreparationWork(recordId) {
    await persistMutation(set, () => get().data, "준비작업을 삭제했습니다.", (data) => {
      const records = data.preparationWorkLogs ?? [];
      if (!records.some((item) => item.id === recordId)) throw new Error("삭제할 준비작업을 찾을 수 없습니다.");
      data.preparationWorkLogs = records.filter((item) => item.id !== recordId);
      data.photos = data.photos.filter((photo) => photo.recordType !== "PREPARATION" || photo.recordId !== recordId);
    });
  },

  async createGroup(bedIds, startDate) {
    const result = await persistMutation<{ sheet: ManagementSheet; displayCode: string }>(set, () => get().data, (saved) => `${saved.displayCode} 관리그룹을 생성했습니다.`, (data) => {
      const selectedBeds = data.beds.filter((bed) => bedIds.includes(bed.id));
      if (selectedBeds.length !== new Set(bedIds).size) throw new Error("선택한 틀을 찾을 수 없습니다.");
      const validation = validateGroupBedSelection(selectedBeds);
      if (validation) throw new Error(validation);
      if (selectedBeds.some((bed) => getActiveGroupForBed(data, bed.id))) throw new Error("다른 활성 관리그룹에서 사용 중인 틀은 선택할 수 없습니다.");
      const firstBed = selectedBeds[0];
      const groupNumber = getNextGroupNumber(data.managementGroups, firstBed.zoneId);
      const timestamp = nowIso();
      const group: ManagementGroup = {
        id: makeId("group"),
        zoneId: firstBed.zoneId,
        zoneNumber: firstBed.zoneNumber,
        groupNumber,
        displayCode: `Z${firstBed.zoneNumber}-G${groupNumber}`,
        status: "ACTIVE",
        startDate,
        endDate: null,
        lastRestoredAt: null,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      const sheet: ManagementSheet = {
        id: makeId("sheet"),
        managementGroupId: group.id,
        status: "ACTIVE",
        startDate,
        endDate: null,
        lastRestoredAt: null,
        createdAt: timestamp,
        updatedAt: timestamp
      };
      data.managementGroups.push(group);
      data.managementSheets.push(sheet);
      addMemberships(data, group, selectedBeds, timestamp, "관리그룹 생성", `${group.displayCode} 관리 시작`);
      return { sheet, displayCode: group.displayCode };
    });
    return result.sheet;
  },

  async addBedsToGroup(groupId, bedIds) {
    await persistMutation(set, () => get().data, "선택한 틀을 관리그룹에 추가했습니다.", (data) => {
      const groupIndex = data.managementGroups.findIndex((item) => item.id === groupId);
      const group = data.managementGroups[groupIndex];
      if (!group) throw new Error("존재하지 않는 관리그룹입니다.");
      const beds = data.beds.filter((bed) => bedIds.includes(bed.id));
      if (beds.length !== new Set(bedIds).size) throw new Error("선택한 틀을 찾을 수 없습니다.");
      const validation = validateAddBedsToGroup(data, group, beds);
      if (validation) throw new Error(validation);
      const timestamp = nowIso();
      addMemberships(data, group, beds, timestamp, "관리 중 틀 추가", `${group.displayCode}에 추가`);
      data.managementGroups[groupIndex] = { ...group, updatedAt: timestamp };
    });
  },

  async removeBedsFromGroup(groupId, bedIds) {
    await persistMutation(set, () => get().data, "선택한 틀을 관리그룹에서 삭제했습니다.", (data) => {
      const group = data.managementGroups.find((item) => item.id === groupId);
      if (!group || group.status !== "ACTIVE") throw new Error("관리 중인 그룹에서만 틀을 뺄 수 있습니다.");
      const validation = validateRemoveBedsFromGroup(data, groupId, bedIds);
      if (validation) throw new Error(validation);
      const memberships = getCurrentMemberships(data, groupId).filter((item) => bedIds.includes(item.bedId));
      releaseMemberships(data, memberships, nowIso(), "관리 중 틀 삭제", `${group.displayCode}에서 제외`);
    });
  },

  async updateManagementBasicInfo(sheetId, input) {
    await persistMutation(set, () => get().data, "관리정보를 저장했습니다.", (data) => {
      const sheetIndex = data.managementSheets.findIndex((item) => item.id === sheetId);
      const sheet = data.managementSheets[sheetIndex];
      if (!sheet) throw new Error("존재하지 않는 관리표입니다.");
      const groupIndex = data.managementGroups.findIndex((item) => item.id === sheet.managementGroupId);
      const group = data.managementGroups[groupIndex];
      if (!group) throw new Error("관리그룹을 찾을 수 없습니다.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) throw new Error("관리 시작일을 입력해 주세요.");
      if (input.endDate && !/^\d{4}-\d{2}-\d{2}$/.test(input.endDate)) throw new Error("관리 종료일을 확인해 주세요.");
      if (input.endDate && input.endDate < input.startDate) throw new Error("시작일보다 이전 날짜는 입력할수 없습니다.");
      const dates = { startDate: input.startDate, endDate: input.endDate, updatedAt: nowIso() };
      data.managementSheets[sheetIndex] = { ...sheet, ...dates };
      data.managementGroups[groupIndex] = { ...group, ...dates };
    });
  },

  async closeManagement(sheetId, endDate) {
    await persistMutation(set, () => get().data, "관리 종료했습니다.", (data) => {
      const sheetIndex = data.managementSheets.findIndex((item) => item.id === sheetId);
      const sheet = data.managementSheets[sheetIndex];
      if (!sheet) throw new Error("존재하지 않는 관리표입니다.");
      if (sheet.status !== "ACTIVE") throw new Error("이미 종료된 관리표입니다.");
      const groupIndex = data.managementGroups.findIndex((item) => item.id === sheet.managementGroupId);
      const group = data.managementGroups[groupIndex];
      if (!group) throw new Error("관리그룹을 찾을 수 없습니다.");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) throw new Error("관리 종료일을 선택해 주세요.");
      if (endDate < sheet.startDate) throw new Error("시작일보다 이전 날짜는 입력할수 없습니다.");
      const timestamp = nowIso();
      data.managementSheets[sheetIndex] = { ...sheet, status: "CLOSED", endDate, updatedAt: timestamp };
      data.managementGroups[groupIndex] = { ...group, status: "CLOSED", endDate, updatedAt: timestamp };
      releaseMemberships(data, getCurrentMemberships(data, group.id), timestamp, "관리 종료", "관리 종료");
      data.statusHistories.push(history("SHEET", sheet.id, "ACTIVE", "CLOSED", "관리 종료"));
    });
  },

  async deleteManagement(sheetId) {
    await persistMutation(set, () => get().data, "삭제했습니다", (data) => {
      const sheet = data.managementSheets.find((item) => item.id === sheetId);
      if (!sheet) throw new Error("존재하지 않는 관리표입니다.");
      const group = data.managementGroups.find((item) => item.id === sheet.managementGroupId);
      if (!group) throw new Error("관리그룹을 찾을 수 없습니다.");
      releaseMemberships(data, getCurrentMemberships(data, group.id), nowIso(), "관리표 삭제", "관리표 삭제");
      const sheetPlantIds = new Set(data.sheetPlants.filter((item) => item.managementSheetId === sheet.id).map((item) => item.id));
      data.managementSheets = data.managementSheets.filter((item) => item.id !== sheet.id);
      data.managementGroups = data.managementGroups.filter((item) => item.id !== group.id);
      data.memberships = data.memberships.filter((item) => item.managementGroupId !== group.id);
      data.sheetPlants = data.sheetPlants.filter((item) => item.managementSheetId !== sheet.id);
      data.workLogs = data.workLogs.filter((item) => item.managementSheetId !== sheet.id && (!item.managementSheetPlantId || !sheetPlantIds.has(item.managementSheetPlantId)));
      data.harvestRecords = data.harvestRecords.filter((item) => item.managementSheetId !== sheet.id && (!item.managementSheetPlantId || !sheetPlantIds.has(item.managementSheetPlantId)));
      data.photos = data.photos.filter((item) => item.managementSheetId !== sheet.id && (!item.managementSheetPlantId || !sheetPlantIds.has(item.managementSheetPlantId)));
      data.scheduleReminders = data.scheduleReminders.filter((item) => item.managementSheetId !== sheet.id && (!item.managementSheetPlantId || !sheetPlantIds.has(item.managementSheetPlantId)));
      data.observationMemos = data.observationMemos.filter((item) => item.managementSheetId !== sheet.id && (!item.managementSheetPlantId || !sheetPlantIds.has(item.managementSheetPlantId)));
      data.pestRecords = data.pestRecords.filter((item) => item.managementSheetId !== sheet.id && (!item.managementSheetPlantId || !sheetPlantIds.has(item.managementSheetPlantId)));
      data.materialUsages = data.materialUsages.filter((item) => item.managementSheetId !== sheet.id);
      data.sheetEvaluations = data.sheetEvaluations.filter((item) => item.managementSheetId !== sheet.id);
      data.statusHistories = data.statusHistories.filter((item) => item.targetId !== sheet.id && item.targetId !== group.id);
    });
  },

  async restoreManagement(sheetId) {
    void sheetId;
    throw new Error("관리종료된 관리표는 복원할 수 없습니다. 필요한 내용만 수정하거나 관리표를 삭제해 주세요.");
  },

  async addPlant(input) {
    const data = requireData(get().data);
    const validation = validateNewPlantName(data.plants, input.name);
    if (validation) throw new Error(validation);
    if (getPlantImages(input).length > 3) throw new Error("식물 사진은 최대 3장까지 등록할 수 있습니다.");
    const timestamp = nowIso();
    data.plants.push({
      id: makeId("plant"),
      name: input.name.trim(),
      normalizedName: normalizePlantName(input.name),
      category: input.category,
      plantingPeriod: input.plantingPeriod,
      seedlingPlantingPeriod: input.seedlingPlantingPeriod,
      harvestPeriod: input.harvestPeriod,
      floweringPeriod: input.floweringPeriod,
      flowerColor: input.flowerColor,
      plantHeight: input.plantHeight,
      isVine: input.isVine,
      compoundFertilizer: input.compoundFertilizer,
      oilCakeFertilizer: input.oilCakeFertilizer,
      specializedFertilizer: input.specializedFertilizer,
      topDressing: input.topDressing,
      watering: input.watering,
      sunlight: input.sunlight,
      notes: input.notes,
      additionalImages: input.additionalImages ?? [],
      imageDataUrl: input.imageDataUrl,
      imageMimeType: input.imageMimeType,
      imageFileSize: input.imageFileSize,
      author: input.author.trim() || "사용자",
      createdAt: timestamp,
      updatedAt: timestamp
    });
    await persist(set, data, "식물을 등록했습니다.");
  },

  async updatePlant(plantId, input) {
    const data = requireData(get().data);
    const plant = data.plants.find((item) => item.id === plantId);
    if (!plant) throw new Error("존재하지 않는 식물입니다.");
    const normalizedName = normalizePlantName(input.name);
    if (!normalizedName) throw new Error("식물명은 필수입니다.");
    if (data.plants.some((item) => item.id !== plantId && item.normalizedName === normalizedName)) {
      throw new Error("동일한 식물명이 이미 등록되어 있습니다.");
    }
    if (getPlantImages(input).length > 3) throw new Error("식물 사진은 최대 3장까지 등록할 수 있습니다.");
    Object.assign(plant, {
      ...input,
      name: input.name.trim(),
      normalizedName,
      author: input.author.trim() || "사용자",
      updatedAt: nowIso()
    });
    await persist(set, data, "수정했습니다.");
  },

  async appendPlantImages(plantId, images) {
    await persistMutation(set, () => get().data, "식물 사진을 추가했습니다.", (data) => {
      const plant = data.plants.find((item) => item.id === plantId);
      if (!plant) throw new Error("식물을 찾을 수 없습니다.");
      const existing = getPlantImages(plant);
      assertPhotoLimit(existing.length, images.length);
      Object.assign(plant, plantImageFields([...existing, ...images]), { updatedAt: nowIso() });
    });
  },

  async deletePlantImage(plantId, imageDataUrl) {
    await persistMutation(set, () => get().data, "사진을 삭제했습니다.", (data) => {
      const plant = data.plants.find((item) => item.id === plantId);
      if (!plant) throw new Error("식물을 찾을 수 없습니다.");
      const images = getPlantImages(plant);
      const index = images.findIndex((image) => image.imageDataUrl === imageDataUrl);
      if (index < 0) throw new Error("사진을 찾을 수 없습니다.");
      images.splice(index, 1);
      Object.assign(plant, plantImageFields(images), { updatedAt: nowIso() });
    });
  },

  async deletePlant(plantId) {
    const data = requireData(get().data);
    const plant = data.plants.find((item) => item.id === plantId);
    if (!plant) throw new Error("존재하지 않는 식물입니다.");
    data.plants = data.plants.filter((item) => item.id !== plantId);
    await persist(set, data, "삭제했습니다");
  },

  async replacePlants(plants) {
    const data = requireData(get().data);
    const normalizedNames = new Set<string>();
    const timestamp = nowIso();
    data.plants = plants.map((plant) => {
      const normalizedName = normalizePlantName(plant.name);
      if (!normalizedName) throw new Error("식물명은 필수입니다.");
      if (normalizedNames.has(normalizedName)) throw new Error(`중복된 식물명이 있습니다: ${plant.name}`);
      normalizedNames.add(normalizedName);
      return {
        ...plant,
        id: plant.id || makeId("plant"),
        normalizedName,
        category: plant.category ?? "CROP",
        plantingPeriod: plant.plantingPeriod ?? "",
        seedlingPlantingPeriod: plant.seedlingPlantingPeriod ?? "",
        harvestPeriod: plant.harvestPeriod ?? "",
        floweringPeriod: plant.floweringPeriod ?? "",
        flowerColor: plant.flowerColor ?? "",
        plantHeight: plant.plantHeight ?? "",
        isVine: plant.isVine ?? false,
        compoundFertilizer: plant.compoundFertilizer ?? "",
        oilCakeFertilizer: "",
        specializedFertilizer: "",
        topDressing: plant.topDressing ?? "",
        watering: plant.watering ?? "",
        sunlight: plant.sunlight ?? "UNKNOWN",
        notes: plant.notes ?? "",
        imageDataUrl: plant.imageDataUrl ?? "",
        imageMimeType: plant.imageMimeType ?? "",
        imageFileSize: plant.imageFileSize ?? 0,
        author: plant.author || "사용자",
        createdAt: plant.createdAt || timestamp,
        updatedAt: timestamp
      };
    });
    await persist(set, data, "식물DB를 복원했습니다.");
  },

  async mergePlants(plants) {
    const data = requireData(get().data);
    const timestamp = nowIso();
    const unmatched: string[] = [];
    let updatedCount = 0;
    for (const plant of plants) {
      const normalizedName = normalizePlantName(plant.name);
      if (!normalizedName) throw new Error("식물명은 필수입니다.");
      const existing = data.plants.find((item) => plant.id && item.id === plant.id)
        ?? data.plants.find((item) => item.normalizedName === normalizedName);
      if (!existing) {
        unmatched.push(plant.name);
        continue;
      }
      if (data.plants.some((item) => item.id !== existing.id && item.normalizedName === normalizedName)) {
        throw new Error(`중복된 식물명이 있습니다: ${plant.name}`);
      }
      Object.assign(existing, {
        name: plant.name.trim(),
        normalizedName,
        category: plant.category ?? existing.category,
        plantingPeriod: plant.plantingPeriod ?? "",
        seedlingPlantingPeriod: plant.seedlingPlantingPeriod ?? "",
        harvestPeriod: plant.harvestPeriod ?? "",
        floweringPeriod: plant.floweringPeriod ?? "",
        flowerColor: plant.flowerColor ?? "",
        plantHeight: plant.plantHeight ?? "",
        isVine: plant.isVine ?? false,
        compoundFertilizer: plant.compoundFertilizer ?? "",
        oilCakeFertilizer: "",
        specializedFertilizer: "",
        topDressing: plant.topDressing ?? "",
        watering: plant.watering ?? "",
        sunlight: plant.sunlight ?? "UNKNOWN",
        notes: plant.notes ?? "",
        imageDataUrl: plant.imageDataUrl || existing.imageDataUrl,
        imageMimeType: plant.imageDataUrl ? plant.imageMimeType : existing.imageMimeType,
        imageFileSize: plant.imageDataUrl ? plant.imageFileSize : existing.imageFileSize,
        additionalImages: plant.additionalImages ?? existing.additionalImages,
        author: plant.author || existing.author || "사용자",
        updatedAt: timestamp
      });
      updatedCount += 1;
    }
    if (unmatched.length > 0) {
      throw new Error(`현재 식물DB에서 찾지 못한 식물이 있습니다: ${unmatched.slice(0, 5).join(", ")}${unmatched.length > 5 ? "..." : ""}`);
    }
    if (updatedCount === 0) throw new Error("부분복원할 식물이 없습니다.");
    await persist(set, data, `식물DB 부분복원 ${updatedCount}개를 반영했습니다.`);
  },

  async addPlantToSheet(sheetId, plantId) {
    await persistMutation(set, () => get().data, "관리표에 식물을 추가했습니다.", (data) => {
      const sheet = data.managementSheets.find((item) => item.id === sheetId);
      if (!sheet || sheet.status !== "ACTIVE") throw new Error("활성 관리표에만 식물을 등록할 수 있습니다.");
      const plant = data.plants.find((item) => item.id === plantId);
      if (!plant) throw new Error("존재하지 않는 식물입니다.");
      const validation = validateAddSheetPlant(data.sheetPlants, sheetId, plantId);
      if (validation) throw new Error(validation);
      const timestamp = nowIso();
      data.sheetPlants.push({
        id: makeId("sheetPlant"),
        managementSheetId: sheetId,
        plantId,
        plantedDate: "",
        plantingMethod: "",
        expectedHarvestPeriod: "",
        finalHarvestDate: "",
        cultivationStatus: "",
        notes: "",
        isActive: true,
        createdAt: timestamp,
        updatedAt: timestamp
      });
    });
  },

  async addPlantToSheetWithCultivation(sheetId, plantId, input) {
    await persistMutation(set, () => get().data, "관리표에 식물을 추가했습니다.", (data) => {
      const sheet = data.managementSheets.find((item) => item.id === sheetId);
      if (!sheet || sheet.status !== "ACTIVE") throw new Error("활성 관리표에만 식물을 등록할 수 있습니다.");
      const plant = data.plants.find((item) => item.id === plantId);
      if (!plant) throw new Error("존재하지 않는 식물입니다.");
      const validation = validateAddSheetPlant(data.sheetPlants, sheetId, plantId);
      if (validation) throw new Error(validation);
      const duplicateCultivation = data.sheetPlants.some((item) => (
        item.managementSheetId === sheetId &&
        item.isActive &&
        item.plantId === plantId &&
        item.plantedDate === input.plantedDate &&
        item.plantingMethod === input.plantingMethod
      ));
      if (duplicateCultivation) throw new Error("이미 같은 심은날짜와 심는방식으로 등록되어 있습니다. 날짜 또는 방식을 다르게 입력해 주세요.");
      const timestamp = nowIso();
      data.sheetPlants.push({
        id: makeId("sheetPlant"),
        managementSheetId: sheetId,
        plantId,
        ...input,
        isActive: true,
        createdAt: timestamp,
        updatedAt: timestamp
      });
    });
  },

  async updateSheetPlant(sheetPlantId, input) {
    const data = requireData(get().data);
    const item = data.sheetPlants.find((sheetPlant) => sheetPlant.id === sheetPlantId);
    if (!item) throw new Error("관리표 식물을 찾을 수 없습니다.");
    Object.assign(item, input, { updatedAt: nowIso() });
    await persist(set, data, "수정했습니다.");
  },

  async stopSheetPlant(sheetPlantId) {
    const data = requireData(get().data);
    const item = data.sheetPlants.find((sheetPlant) => sheetPlant.id === sheetPlantId);
    if (!item) throw new Error("관리표 식물을 찾을 수 없습니다.");
    item.isActive = false;
    item.cultivationStatus = "STOPPED";
    item.updatedAt = nowIso();
    await persist(set, data, "해제했습니다.");
  },

  async addWorkLog(input, photo) {
    return persistMutation(set, () => get().data, "작업이력을 저장했습니다.", (data) => {
      const timestamp = nowIso();
      const record = { ...input, id: makeId("work"), batchId: null, createdAt: timestamp, updatedAt: timestamp };
      data.workLogs.push(record);
      for (const item of attachedPhotos(photo)) {
        data.photos.push(makeAttachedPhoto(item, input.managementSheetId, input.managementSheetPlantId, "WORK", record.id));
      }
      return record;
    });
  },

  async deleteWorkLog(workLogId) {
    const data = requireData(get().data);
    const workLog = data.workLogs.find((item) => item.id === workLogId);
    if (!workLog) throw new Error("존재하지 않는 작업이력입니다.");
    const deletedWorkLogIds = new Set(data.workLogs.filter((item) => workLog.batchId ? item.batchId === workLog.batchId : item.id === workLogId).map((item) => item.id));
    data.workLogs = data.workLogs.filter((item) => workLog.batchId ? item.batchId !== workLog.batchId : item.id !== workLogId);
    data.photos = data.photos.filter((item) => item.recordType !== "WORK" || !item.recordId || !deletedWorkLogIds.has(item.recordId));
    await persist(set, data, "삭제했습니다");
  },

  async addZoneWorkLog(zoneId, workDate, workType, content, photo) {
    return persistMutation(set, () => get().data, "Zone 전체 작업이력을 저장했습니다.", (data) => {
      const activeGroups = data.managementGroups.filter((group) => group.zoneId === zoneId && group.status === "ACTIVE");
      const activeSheets = data.managementSheets.filter((sheet) => activeGroups.some((group) => group.id === sheet.managementGroupId) && sheet.status === "ACTIVE");
      if (activeSheets.length === 0) throw new Error("해당 Zone에 활성 관리표가 없습니다.");
      const timestamp = nowIso();
      const batchId = makeId("batch");
      const records: WorkLog[] = [];
      for (const sheet of activeSheets) {
        const record = {
          id: makeId("work"),
          managementSheetId: sheet.id,
          managementSheetPlantId: null,
          workDate,
          workType,
          content,
          author: "사용자",
          batchId,
          createdAt: timestamp,
          updatedAt: timestamp
        };
        data.workLogs.push(record);
        records.push(record);
        for (const item of attachedPhotos(photo)) {
          data.photos.push(makeAttachedPhoto(item, sheet.id, null, "WORK", record.id));
        }
      }
      return records;
    });
  },

  async addWorkForBeds(zoneId, bedIds, input, photos) {
    await persistMutation(set, () => get().data, "선택한 틀에 작업을 저장했습니다.", (data) => {
      const ids = new Set(bedIds);
      const targets = getWorkBedTargets(data, zoneId).filter(({ bed }) => ids.has(bed.id));
      if (!ids.size || targets.length !== ids.size) throw new Error("같은 Zone에서 작업한 틀을 선택해 주세요.");

      const bedsBySheet = new Map<string | null, string[]>();
      for (const target of targets) {
        const sheetId = target.sheetId ?? null;
        const idsForSheet = bedsBySheet.get(sheetId) ?? [];
        idsForSheet.push(target.bed.id);
        bedsBySheet.set(sheetId, idsForSheet);
      }

      const attachments = attachedPhotos(photos);
      const timestamp = nowIso();
      for (const { date, scheduled } of input.dates) {
        const batchId = bedsBySheet.size > 1 ? makeId(scheduled ? "scheduleBatch" : "batch") : null;
        for (const [managementSheetId, targetBedIds] of bedsBySheet) {
          const managementSheetPlantId = managementSheetId === input.sourceSheetId ? input.sourcePlantId : null;
          const shared = { managementSheetId, managementSheetPlantId, bedIds: targetBedIds, zoneId,
            content: input.content, batchId, createdAt: timestamp, updatedAt: timestamp };
          if (scheduled) {
            data.scheduleReminders.push({ ...shared, id: makeId("schedule"), dueDate: date,
              category: input.workType, isDone: false, completedAt: null });
            continue;
          }
          const id = makeId("work");
          data.workLogs.push({ ...shared, id, workDate: date, workType: input.workType, author: "사용자" });
          for (const item of attachments) data.photos.push(makeAttachedPhoto({ ...item, photoDate: date }, managementSheetId, managementSheetPlantId, "WORK", id));
        }
      }
    });
  },

  async addHarvestRecord(input, photo) {
    return persistMutation(set, () => get().data, "수확기록을 저장했습니다.", (data) => {
      const timestamp = nowIso();
      const record = { ...input, id: makeId("harvest"), createdAt: timestamp, updatedAt: timestamp };
      data.harvestRecords.push(record);
      for (const item of attachedPhotos(photo)) {
        data.photos.push(makeAttachedPhoto(item, input.managementSheetId, input.managementSheetPlantId, "HARVEST", record.id));
      }
      return record;
    });
  },

  async deleteHarvestRecord(harvestRecordId) {
    const data = requireData(get().data);
    const exists = data.harvestRecords.some((item) => item.id === harvestRecordId);
    if (!exists) throw new Error("존재하지 않는 수확기록입니다.");
    data.harvestRecords = data.harvestRecords.filter((item) => item.id !== harvestRecordId);
    data.photos = data.photos.filter((item) => item.recordType !== "HARVEST" || item.recordId !== harvestRecordId);
    await persist(set, data, "삭제했습니다");
  },

  async addPhoto(input) {
    if (input.recordType && input.recordId) {
      const target = { recordType: input.recordType, recordId: input.recordId };
      await get().appendRecordPhotos(target, [input]);
      return photosForTarget(get().data!.photos, target).slice(-1)[0];
    }
    return (await get().addPhotos([input]))[0];
  },

  async addPhotos(inputs) {
    const albumId = inputs[0]?.albumId ?? makeId("album");
    return persistMutation(set, () => get().data, "사진을 저장했습니다.", (data) => {
      assertPhotoLimit(photosForTarget(data.photos, { recordType: null, recordId: albumId }).length, inputs.length);
      const first = inputs[0];
      const sheet = data.managementSheets.find((item) => item.id === first.managementSheetId);
      if (!sheet) throw new Error("존재하지 않는 관리표입니다.");
      if (inputs.some((item) => item.managementSheetId !== first.managementSheetId)) throw new Error("같은 관리표의 사진만 함께 저장할 수 있습니다.");
      const photos = inputs.map((input) => ({ ...input, albumId, recordType: null, recordId: null, id: makeId("photo"), createdAt: nowIso() }));
      data.photos.push(...photos);
      return photos;
    });
  },

  async appendRecordPhotos(target, inputs) {
    await persistMutation(set, () => get().data, "사진을 추가했습니다.", (data) => {
      const existing = photosForTarget(data.photos, target);
      assertPhotoLimit(existing.length, inputs.length);
      if (target.recordType === "PREPARATION") {
        if (!data.preparationWorkLogs?.some((item) => item.id === target.recordId)) throw new Error("준비작업을 찾을 수 없습니다.");
        for (const input of inputs) data.photos.push(makeAttachedPhoto(input, null, null, "PREPARATION", target.recordId));
      } else if (target.recordType) {
        const records = target.recordType === "WORK" ? data.workLogs
          : target.recordType === "OBSERVATION" ? data.observationMemos
          : target.recordType === "PEST" ? data.pestRecords : data.harvestRecords;
        const record = records.find((item) => item.id === target.recordId);
        if (!record) throw new Error("사진을 추가할 기록을 찾을 수 없습니다.");
        for (const input of inputs) data.photos.push(makeAttachedPhoto(input, record.managementSheetId, record.managementSheetPlantId, target.recordType, record.id));
      } else {
        const original = existing[0];
        if (!original || !original.managementSheetId) throw new Error("사진기록을 찾을 수 없습니다.");
        for (const input of inputs) data.photos.push({
          ...input, id: makeId("photo"), albumId: target.recordId, recordType: null, recordId: null,
          managementSheetId: original.managementSheetId, managementSheetPlantId: original.managementSheetPlantId,
          createdAt: nowIso()
        });
      }
    });
  },

  async deletePhoto(photoId) {
    await persistMutation(set, () => get().data, "삭제했습니다", (data) => {
      if (!data.photos.some((item) => item.id === photoId)) throw new Error("존재하지 않는 사진입니다.");
      data.photos = data.photos.filter((item) => item.id !== photoId);
    });
  },

  async addScheduleReminder(input) {
    await persistMutation(set, () => get().data, "다음일정을 저장했습니다.", (data) => {
      const timestamp = nowIso();
      data.scheduleReminders.push({ ...input, id: makeId("schedule"), isDone: false, completedAt: null, batchId: null, createdAt: timestamp, updatedAt: timestamp });
    });
  },

  async addZoneScheduleReminder(zoneId, dueDate, category, content) {
    await persistMutation(set, () => get().data, "Zone 전체 다음일정을 저장했습니다.", (data) => {
      const activeGroups = data.managementGroups.filter((group) => group.zoneId === zoneId && group.status === "ACTIVE");
      const activeSheets = data.managementSheets.filter((sheet) => activeGroups.some((group) => group.id === sheet.managementGroupId) && sheet.status === "ACTIVE");
      if (activeSheets.length === 0) throw new Error("해당 Zone에 활성 관리표가 없습니다.");
      const timestamp = nowIso();
      const batchId = makeId("scheduleBatch");
      for (const sheet of activeSheets) {
        data.scheduleReminders.push({
          id: makeId("schedule"),
          managementSheetId: sheet.id,
          managementSheetPlantId: null,
          dueDate,
          category,
          content,
          isDone: false,
          completedAt: null,
          batchId,
          createdAt: timestamp,
          updatedAt: timestamp
        });
      }
    });
  },

  async completeScheduleReminder(reminderId, scope = "batch") {
    await persistMutation(set, () => get().data, "완료 처리하고 작업이력에 기록했습니다.", (data) => {
      const reminder = data.scheduleReminders.find((item) => item.id === reminderId);
      if (!reminder) throw new Error("존재하지 않는 일정입니다.");
      if (reminder.isDone) throw new Error("이미 완료 처리된 일정입니다.");
      const timestamp = nowIso();
      const targets = scope === "batch" && reminder.batchId
        ? data.scheduleReminders.filter((item) => item.batchId === reminder.batchId && !item.isDone)
        : [reminder];
      const workBatchId = targets.length > 1 ? makeId("batch") : null;
      const targetIds = new Set(targets.map((item) => item.id));
      data.scheduleReminders = data.scheduleReminders.map((item) => targetIds.has(item.id)
        ? { ...item, isDone: true, completedAt: timestamp, updatedAt: timestamp } : item);
      for (const target of targets) {
        data.workLogs.push({
          id: makeId("work"),
          managementSheetId: target.managementSheetId,
          managementSheetPlantId: target.managementSheetPlantId,
          ...(target.bedIds ? { bedIds: target.bedIds } : {}),
          ...(target.zoneId ? { zoneId: target.zoneId } : {}),
          workDate: todayIsoDate(),
          workType: target.category,
          content: target.content,
          author: "사용자",
          batchId: workBatchId,
          createdAt: timestamp,
          updatedAt: timestamp
        });
      }
    });
  },

  async toggleScheduleReminder(reminderId) {
    const data = requireData(get().data);
    const reminder = data.scheduleReminders.find((item) => item.id === reminderId);
    if (!reminder) throw new Error("존재하지 않는 일정입니다.");
    const nextDone = !reminder.isDone;
    const timestamp = nowIso();
    const targets = reminder.batchId ? data.scheduleReminders.filter((item) => item.batchId === reminder.batchId) : [reminder];
    for (const target of targets) {
      target.isDone = nextDone;
      target.completedAt = nextDone ? timestamp : null;
      target.updatedAt = timestamp;
    }
    await persist(set, data, nextDone ? "완료 처리했습니다." : "완료를 해제했습니다.");
  },

  async deleteScheduleReminder(reminderId, scope = "single") {
    const data = requireData(get().data);
    const reminder = data.scheduleReminders.find((item) => item.id === reminderId);
    if (!reminder) throw new Error("존재하지 않는 일정입니다.");
    data.scheduleReminders = data.scheduleReminders.filter((item) => {
      if (scope === "batch" && reminder.batchId) {
        return item.batchId !== reminder.batchId || item.isDone;
      }
      return item.id !== reminderId;
    });
    await persist(set, data, "삭제했습니다");
  },

  async addObservationMemo(input, photo) {
    return persistMutation(set, () => get().data, "관찰기록을 저장했습니다.", (data) => {
      const timestamp = nowIso();
      const memo = { ...input, id: makeId("observation"), createdAt: timestamp, updatedAt: timestamp };
      data.observationMemos.push(memo);
      for (const item of attachedPhotos(photo)) {
        data.photos.push(makeAttachedPhoto(item, input.managementSheetId, input.managementSheetPlantId, "OBSERVATION", memo.id));
      }
      return memo;
    });
  },

  async deleteObservationMemo(memoId) {
    const data = requireData(get().data);
    const exists = data.observationMemos.some((item) => item.id === memoId);
    if (!exists) throw new Error("존재하지 않는 관찰기록입니다.");
    data.observationMemos = data.observationMemos.filter((item) => item.id !== memoId);
    data.photos = data.photos.filter((item) => item.recordType !== "OBSERVATION" || item.recordId !== memoId);
    await persist(set, data, "삭제했습니다");
  },

  async addPestRecord(input, photo) {
    return persistMutation(set, () => get().data, "병해충기록을 저장했습니다.", (data) => {
      const timestamp = nowIso();
      const record = { ...input, id: makeId("pest"), createdAt: timestamp, updatedAt: timestamp };
      data.pestRecords.push(record);
      for (const item of attachedPhotos(photo)) {
        data.photos.push(makeAttachedPhoto(item, input.managementSheetId, input.managementSheetPlantId, "PEST", record.id));
      }
      return record;
    });
  },

  async deletePestRecord(pestRecordId) {
    const data = requireData(get().data);
    const exists = data.pestRecords.some((item) => item.id === pestRecordId);
    if (!exists) throw new Error("존재하지 않는 병해충기록입니다.");
    data.pestRecords = data.pestRecords.filter((item) => item.id !== pestRecordId);
    data.photos = data.photos.filter((item) => item.recordType !== "PEST" || item.recordId !== pestRecordId);
    await persist(set, data, "삭제했습니다");
  },

  async addMaterialUsage(input) {
    await persistMutation(set, () => get().data, "비용/자재사용을 저장했습니다.", (data) => {
      const timestamp = nowIso();
      data.materialUsages.push({ ...input, id: makeId("material"), createdAt: timestamp, updatedAt: timestamp });
    });
  },

  async deleteMaterialUsage(materialUsageId) {
    const data = requireData(get().data);
    const exists = data.materialUsages.some((item) => item.id === materialUsageId);
    if (!exists) throw new Error("존재하지 않는 비용/자재사용 기록입니다.");
    data.materialUsages = data.materialUsages.filter((item) => item.id !== materialUsageId);
    await persist(set, data, "삭제했습니다");
  },

  async upsertSheetEvaluation(input) {
    await persistMutation(set, () => get().data, "요약/평가를 저장했습니다.", (data) => {
      const timestamp = nowIso();
      const evaluation = data.sheetEvaluations.find((item) => item.managementSheetId === input.managementSheetId);
      if (evaluation) {
        Object.assign(evaluation, input, { updatedAt: timestamp });
      } else {
        data.sheetEvaluations.push({ ...input, id: makeId("evaluation"), createdAt: timestamp, updatedAt: timestamp });
      }
    });
  },

  async updateBedLayout(bedId, patch) {
    const data = requireData(get().data);
    const bed = data.beds.find((item) => item.id === bedId);
    if (!bed) throw new Error("존재하지 않는 틀입니다.");
    Object.assign(bed, patch, { updatedAt: nowIso() });
    await persist(set, data, "수정했습니다.");
  },

  async resetData() {
    const currentData = get().data;
    const data = createInitialData();
    data.plants = currentData?.plants ?? [];
    await repository.reset(data);
    void writeSnapshot(data);
    set({ data, notice: { type: "success", message: "개발용 초기화를 완료했습니다. 식물DB는 보존했습니다." } });
  },

  async deleteAllPlants() {
    const data = requireData(get().data);
    data.plants = [];
    data.sheetPlants = [];
    for (const item of data.workLogs) item.managementSheetPlantId = null;
    for (const item of data.photos) item.managementSheetPlantId = null;
    for (const item of data.scheduleReminders) item.managementSheetPlantId = null;
    for (const item of data.observationMemos) item.managementSheetPlantId = null;
    for (const item of data.pestRecords) item.managementSheetPlantId = null;
    data.harvestRecords = [];
    data.statusHistories = data.statusHistories.filter((item) => item.targetType !== "PLANT");
    await persist(set, data, "식물DB를 전체 삭제했습니다.");
  },

  async exportJson() {
    return repository.exportJson();
  },

  async importJson(json) {
    const data = await repository.importJson(json);
    const normalized = withDefaults(data);
    void writeSnapshot(normalized);
    set({ data: normalized, notice: { type: "success", message: "백업 데이터를 가져왔습니다." } });
  }
}));
