// src/Main.tsx
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Box,
  Breadcrumbs,
  Button,
  CircularProgress,
  Link,
  Typography,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  TextField,
} from "@mui/material";
import { Home as HomeIcon, NoteAdd as NoteAddIcon } from "@mui/icons-material";

import FileGrid, { encodeKey, FileItem, isDirectory } from "./FileGrid";
import MultiSelectToolbar from "./MultiSelectToolbar";
import UploadDrawer, { UploadFab } from "./UploadDrawer";
import TextPadDrawer from "./TextPadDrawer";
import {
  buildShareFileUrl,
  copyPaste,
  DriveSessionUser,
  fetchPath,
} from "./app/transfer";
import { useTransferQueue, useUploadEnqueue } from "./app/transferQueue";
import { SortField, SortOrder, ViewMode } from "./App";

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <Box
      sx={{
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        height: "100%",
      }}
    >
      {children}
    </Box>
  );
}

function PathBreadcrumb({
  path,
  onCwdChange,
}: {
  path: string;
  onCwdChange: (newCwd: string) => void;
}) {
  const parts = path.replace(/\/$/, "").split("/");

  return (
    <Breadcrumbs separator="›" sx={{ padding: 1 }}>
      <Button onClick={() => onCwdChange("")} sx={{ minWidth: 0, padding: 0 }}>
        <HomeIcon />
      </Button>
      {parts.map((part, index) =>
        index === parts.length - 1 ? (
          <Typography key={index} color="text.primary">
            {part}
          </Typography>
        ) : (
          <Link
            key={index}
            component="button"
            onClick={() => {
              onCwdChange(parts.slice(0, index + 1).join("/") + "/");
            }}
          >
            {part}
          </Link>
        )
      )}
    </Breadcrumbs>
  );
}

function DropZone({
  children,
  onDrop,
}: {
  children: React.ReactNode;
  onDrop: (files: FileList) => void;
}) {
  const [dragging, setDragging] = useState(false);

  return (
    <Box
      sx={{
        flexGrow: 1,
        overflowY: "auto",
        backgroundColor: (theme) => theme.palette.background.default,
        filter: dragging ? "brightness(0.9)" : "none",
        transition: "filter 0.2s",
      }}
      onDragEnter={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(e.dataTransfer.files);
        setDragging(false);
      }}
    >
      {children}
    </Box>
  );
}

function Main({
  search,
  onError,
  sortField,
  sortOrder,
  viewMode,
  setShowProgressDialog,
  sessionUser,
  onSessionUserChange,
}: {
  search: string;
  onError: (error: Error) => void;
  sortField: SortField;
  sortOrder: SortOrder;
  viewMode: ViewMode;
  setShowProgressDialog: (show: boolean) => void;
  sessionUser: DriveSessionUser | null;
  onSessionUserChange: (user: DriveSessionUser | null) => void;
}) {
  const [cwd, setCwd] = useState("");
  const [files, setFiles] = useState<FileItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [multiSelected, setMultiSelected] = useState<string[] | null>(null);
  const [showUploadDrawer, setShowUploadDrawer] = useState(false);
  const [showTextPadDrawer, setShowTextPadDrawer] = useState(false);
  const [lastUploadKey, setLastUploadKey] = useState<string | null>(null);

  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  const transferQueue = useTransferQueue();
  const uploadEnqueue = useUploadEnqueue();

  const isReadOnly = sessionUser?.permission === "RO";

  const fetchFiles = useCallback(() => {
    fetchPath(cwd)
      .then(({ items, sessionUser: nextUser }) => {
        setFiles(items);
        if (nextUser) {
          onSessionUserChange(nextUser);
        }
        setMultiSelected(null);
      })
      .catch(onError)
      .finally(() => setLoading(false));
  }, [cwd, onError, onSessionUserChange]);

  useEffect(() => setLoading(true), [cwd]);

  useEffect(() => {
    fetchFiles();
  }, [fetchFiles]);

  useEffect(() => {
    if (!transferQueue.length) return;
    const lastFile = transferQueue[transferQueue.length - 1];
    if (["pending", "in-progress"].includes(lastFile.status)) {
      setLastUploadKey(lastFile.remoteKey);
    } else if (lastUploadKey) {
      if (lastFile.status === "failed" && lastFile.error) {
        onError(
          lastFile.error instanceof Error
            ? lastFile.error
            : new Error(String(lastFile.error))
        );
      }
      fetchFiles();
      setLastUploadKey(null);
    }
  }, [cwd, fetchFiles, lastUploadKey, onError, transferQueue]);

  const filteredFiles = useMemo(() => {
    const result = search
      ? files.filter((file) =>
          file.key.toLowerCase().includes(search.toLowerCase())
        )
      : [...files];

    result.sort((a, b) => {
      const aIsDir = isDirectory(a);
      const bIsDir = isDirectory(b);
      if (aIsDir && !bIsDir) return -1;
      if (!aIsDir && bIsDir) return 1;

      let cmp = 0;
      switch (sortField) {
        case "name":
          cmp = a.key.localeCompare(b.key);
          break;
        case "time":
          const timeA = new Date(a.uploaded || 0).getTime();
          const timeB = new Date(b.uploaded || 0).getTime();
          cmp = timeA - timeB;
          break;
        case "size":
          cmp = (a.size || 0) - (b.size || 0);
          break;
        case "type":
          const typeA = a.httpMetadata?.contentType || "";
          const typeB = b.httpMetadata?.contentType || "";
          cmp = typeA.localeCompare(typeB);
          break;
      }
      return sortOrder === "asc" ? cmp : -cmp;
    });

    return result;
  }, [files, search, sortField, sortOrder]);

  const handleMultiSelect = useCallback((key: string) => {
    setMultiSelected((prev) => {
      if (prev === null) return [key];
      if (prev.includes(key)) {
        const updated = prev.filter((k) => k !== key);
        return updated.length ? updated : null;
      }
      return [...prev, key];
    });
  }, []);

  return (
    <>
      {cwd && <PathBreadcrumb path={cwd} onCwdChange={setCwd} />}

      {loading ? (
        <Centered>
          <CircularProgress />
        </Centered>
      ) : (
        <DropZone
          onDrop={(droppedFiles) => {
            if (isReadOnly) {
              onError(new Error("当前账号为只读模式 (RO)，无法上传文件"));
              return;
            }
            uploadEnqueue(
              ...Array.from(droppedFiles).map((file) => ({
                file,
                basedir: cwd,
              }))
            );
            setShowProgressDialog(true);
          }}
        >
          <FileGrid
            files={filteredFiles}
            onCwdChange={(newCwd: string) => setCwd(newCwd)}
            multiSelected={multiSelected}
            onMultiSelect={handleMultiSelect}
            emptyMessage={<Centered>没有找到文件和文件夹</Centered>}
            viewMode={viewMode}
            currentUsername={sessionUser?.username}
          />
        </DropZone>
      )}

      {multiSelected === null && !isReadOnly && (
        <>
          <UploadFab onClick={() => setShowUploadDrawer(true)} />
          <Button
            variant="contained"
            startIcon={<NoteAddIcon />}
            sx={{
              position: "fixed",
              bottom: 90,
              right: 24,
              zIndex: 999,
            }}
            onClick={() => setShowTextPadDrawer(true)}
          >
            新建笔记
          </Button>
        </>
      )}

      {!isReadOnly && (
        <>
          <UploadDrawer
            open={showUploadDrawer}
            setOpen={setShowUploadDrawer}
            cwd={cwd}
            onUpload={fetchFiles}
            setShowProgressDialog={setShowProgressDialog}
          />

          <TextPadDrawer
            open={showTextPadDrawer}
            setOpen={setShowTextPadDrawer}
            cwd={cwd}
            onUpload={fetchFiles}
          />
        </>
      )}

      <MultiSelectToolbar
        multiSelected={multiSelected}
        readOnly={isReadOnly}
        onClose={() => setMultiSelected(null)}
        onDownload={() => {
          if (multiSelected?.length !== 1) return;
          const file = files.find((f) => f.key === multiSelected[0]);
          if (!file) return;

          const a = document.createElement("a");
          a.href = buildShareFileUrl(file, sessionUser?.username);
          a.download = file.key.split("/").pop()!;
          a.click();
        }}
        onRename={() => {
          if (isReadOnly || multiSelected?.length !== 1) return;
          const oldName =
            multiSelected[0].replace(/\/$/, "").split("/").pop() || "";
          setRenameValue(oldName);
          setRenameDialogOpen(true);
        }}
        onDelete={() => {
          if (isReadOnly || !multiSelected?.length) return;
          setDeleteDialogOpen(true);
        }}
        onShare={async () => {
          if (multiSelected?.length !== 1) return;
          const file = files.find((f) => f.key === multiSelected[0]);
          if (!file) return;

          const url = new URL(
            buildShareFileUrl(file, sessionUser?.username),
            window.location.href
          );
          if (navigator.share) {
            try {
              await navigator.share({ url: url.toString() });
            } catch {
              // ignore cancel
            }
          } else if (navigator.clipboard) {
            await navigator.clipboard.writeText(url.toString());
            onError(new Error("分享链接已复制到剪贴板"));
          }
        }}
      />

      {/* 重命名弹窗 */}
      <Dialog
        open={renameDialogOpen}
        onClose={() => setRenameDialogOpen(false)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>重命名</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            margin="dense"
            label="新名称"
            type="text"
            fullWidth
            variant="standard"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter")
                document.getElementById("btn-confirm-rename")?.click();
            }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenameDialogOpen(false)}>取消</Button>
          <Button
            id="btn-confirm-rename"
            onClick={async () => {
              const trimmedName = renameValue.trim();
              if (
                !trimmedName ||
                trimmedName === "." ||
                trimmedName === ".." ||
                trimmedName.includes("/") ||
                trimmedName.includes("\\")
              ) {
                onError(new Error("无效的名称：不能包含斜杠或 .."));
                return;
              }
              try {
                if (multiSelected?.length === 1) {
                  await copyPaste(multiSelected[0], cwd + trimmedName, true);
                  fetchFiles();
                }
              } catch (err: any) {
                onError(err instanceof Error ? err : new Error(String(err)));
              } finally {
                setRenameDialogOpen(false);
                setMultiSelected(null);
              }
            }}
          >
            确定
          </Button>
        </DialogActions>
      </Dialog>

      {/* 删除确认弹窗 */}
      <Dialog
        open={deleteDialogOpen}
        onClose={() => setDeleteDialogOpen(false)}
      >
        <DialogTitle>确认删除</DialogTitle>
        <DialogContent>
          <DialogContentText>
            是否永久删除选中的 {multiSelected?.length} 个项目？此操作无法恢复。
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialogOpen(false)}>取消</Button>
          <Button
            color="error"
            onClick={async () => {
              try {
                if (multiSelected?.length) {
                  for (const key of multiSelected) {
                    const res = await fetch(`/webdav/${encodeKey(key)}`, {
                      method: "DELETE",
                    });
                    if (!res.ok) {
                      throw new Error("删除失败或无权限");
                    }
                  }
                  fetchFiles();
                }
              } catch (err: any) {
                onError(err instanceof Error ? err : new Error(String(err)));
              } finally {
                setDeleteDialogOpen(false);
                setMultiSelected(null);
              }
            }}
          >
            删除
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

export default Main;
