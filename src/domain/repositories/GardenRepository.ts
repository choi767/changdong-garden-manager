import type { AppData } from "../entities/models";

export interface GardenRepository {
  load(onPreview?: (data: AppData) => void, cachedData?: AppData): Promise<AppData>;
  save(data: AppData): Promise<void>;
  reset(data: AppData): Promise<void>;
  exportJson(): Promise<string>;
  importJson(json: string): Promise<AppData>;
}
