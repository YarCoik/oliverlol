import {
  bigint,
  boolean,
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const files = pgTable("files", {
  // Короткий публичный идентификатор (kappa.lol/abc123)
  id: text("id").primaryKey(),
  // Имя файла на диске (внутри UPLOAD_DIR)
  storedName: text("stored_name").notNull(),
  // Оригинальное имя (сохраняется всегда, но отдаётся только если shareName = true)
  originalName: text("original_name").notNull(),
  shareName: boolean("share_name").notNull().default(false),
  ext: text("ext").notNull().default(""),
  mime: text("mime").notNull().default("application/octet-stream"),
  size: bigint("size", { mode: "number" }).notNull(),
  // Токен для удаления файла загрузившим
  deleteToken: text("delete_token").notNull(),
  views: integer("views").notNull().default(0),
  uploaderIp: text("uploader_ip"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type FileRow = typeof files.$inferSelect;
