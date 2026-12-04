import { del, getFile, postFile } from "./client";
import type { AttachmentDto } from "./stock";

/** Admin only: receipts and photos on a purchase request or an incoming stock transaction. */
export const attachments = {
  add: (parent: string, file: Blob) => postFile<AttachmentDto>(`${parent}/attachments`, file),
  remove: (id: number) => del<null>(`/attachments/${id}`),
  download: (id: number) => getFile(`/attachments/${id}`),
};
