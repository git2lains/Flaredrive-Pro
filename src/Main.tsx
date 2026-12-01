// src/Main.tsx
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  Breadcrumbs,
  Button,
  CircularProgress,
  FormControlLabel,
  Link,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  Stack,
  Typography,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  TextField,
} from "@mui/material";
import {
  Check as CheckIcon,
  ContentCopy as ContentCopyIcon,
  Home as HomeIcon,
  NoteAdd as NoteAddIcon,
  Share as ShareIcon,
} from "@mui/icons-material";

import FileGrid, { FileItem, isDirectory } from "./FileGrid";
import MultiSelectToolbar from "./MultiSelectToolbar";
import UploadDrawer, { UploadFab } from "./UploadDrawer";
import TextPadDrawer from "./TextPadDrawer";
import { createShareLink } from "./app/auth";
import {
  buildShareFileUrl,
  buildShareUrlFromKeyAndToken,
  copyPaste,
  deleteDriveItem,
  DriveSessionUser,
  fetchPath,
} from "./app/transfer";
import { useTransferQueue, useUploadEnqueue } from "./app/transferQueue";
import { SortField, SortOrder, ViewMode } from "./App";

type ShareExpiryMode = "custom" | "permanent";
type ShareDurationUnit = "days" | "hours";

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below
    }
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "-9999px";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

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
  onNotify,
  sortField,
  sortOrder,
  viewMode,
  setShowProgressDialog,
  sessionUser,
  publicRead,
  onSessionUserChange,
}: {
  search: string;
  onError: (error: Error) => void;
  onNotify?: (message: string) => void;
  sortField: SortField;
  sortOrder: SortOrder;
  viewMode: ViewMode;
  setShowProgressDialog: (show: boolean) => void;
  sessionUser: DriveSessionUser | null;
  publicRead?: boolean;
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
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [shareTargetKey, setShareTargetKey] = useState<string | null>(null);
  const [shareFileName, setShareFileName] = useState("");
  const [shareExpiryMode, setShareExpiryMode] =
    useState<ShareExpiryMode>("custom");
  const [shareDurationValue, setShareDurationValue] = useState("7");
  const [shareDurationUnit, setShareDurationUnit] =
    useState<ShareDurationUnit>("days");
  const [shareUrl, setShareUrl] = useState("");
  const [shareExpiresAt, setShareExpiresAt] = useState<number | null>(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const shareJustOpenedRef = useRef(false);

  const handleCloseShareDialog = useCallback(() => {
    setShareDialogOpen(false);
    setShareCopied(false);
    setShareTargetKey(null);
    setMultiSelected(null);
  }, []);

  useEffect(() => {
    if (!shareDialogOpen || !shareTargetKey) {
      return;
    }

    setShareCopied(false);

    let ttlSeconds = 0;
    if (shareExpiryMode === "custom") {
      const trimmed = shareDurationValue.trim();
      const num = Number(trimmed);
      const maxVal = shareDurationUnit === "days" ? 3650 : 87600;
      if (!trimmed || !Number.isFinite(num) || num <= 0) {
        setShareError("请输入大于 0 的有效时长");
        setShareUrl("");
        setShareExpiresAt(null);
        setShareLoading(false);
        return;
      }
      if (num > maxVal) {
        setShareError(
          shareDurationUnit === "days"
            ? "自定义时长最多不超过 3650 天"
            : "自定义时长最多不超过 87600 小时"
        );
        setShareUrl("");
        setShareExpiresAt(null);
        setShareLoading(false);
        return;
      }
      ttlSeconds = Math.round(
        num * (shareDurationUnit === "days" ? 86400 : 3600)
      );
      if (ttlSeconds < 60) {
        setShareError("自定义时长至少为 1 分钟");
        setShareUrl("");
        setShareExpiresAt(null);
        setShareLoading(false);
        return;
      }
    }

    const expiresInSeconds = shareExpiryMode === "permanent" ? 0 : ttlSeconds;
    setShareError(null);
    setShareLoading(true);

    const delayMs =
      shareJustOpenedRef.current || shareExpiryMode === "permanent" ? 0 : 200;
    shareJustOpenedRef.current = false;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await createShareLink(
          { path: shareTargetKey, expiresInSeconds },
          controller.signal
        );
        if (controller.signal.aborted) return;
        const url = new URL(
          buildShareUrlFromKeyAndToken(shareTargetKey, res.token),
          window.location.href
        );
        setShareUrl(url.toString());
        setShareExpiresAt(res.expiresAt);
        setShareLoading(false);
      } catch (err: any) {
        if (controller.signal.aborted) return;
        setShareError(err?.message || "生成分享链接失败");
        setShareUrl("");
        setShareExpiresAt(null);
        setShareLoading(false);
      }
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    shareDialogOpen,
    shareTargetKey,
    shareExpiryMode,
    shareDurationValue,
    shareDurationUnit,
  ]);

  const transferQueue = useTransferQueue();
  const uploadEnqueue = useUploadEnqueue();

  const isReadOnly = sessionUser
    ? sessionUser.permission === "RO"
    : Boolean(publicRead);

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
          a.href = buildShareFileUrl(file);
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
        onShare={() => {
          if (multiSelected?.length !== 1) return;
          const file = files.find((f) => f.key === multiSelected[0]);
          if (!file) return;

          setShareTargetKey(file.key);
          setShareFileName(file.key.split("/").pop() || file.key);
          setShareExpiryMode("custom");
          setShareDurationValue("7");
          setShareDurationUnit("days");
          setShareUrl("");
          setShareExpiresAt(null);
          setShareError(null);
          setShareCopied(false);
          shareJustOpenedRef.current = true;
          setShareDialogOpen(true);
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
                    await deleteDriveItem(key);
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

      {/* 自定义分享链接弹窗 */}
      <Dialog
        open={shareDialogOpen}
        onClose={handleCloseShareDialog}
        fullWidth
        maxWidth="sm"
        PaperProps={{
          sx: {
            borderRadius: 3,
            backgroundColor: "rgba(20, 22, 37, 0.94)",
            border: "1px solid rgba(255, 255, 255, 0.1)",
          },
        }}
      >
        <DialogTitle>
          <Stack direction="row" alignItems="center" spacing={1}>
            <ShareIcon fontSize="small" sx={{ color: "#8c82ff" }} />
            <span>分享文件</span>
          </Stack>
        </DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ mt: 0.5 }}>
            <Typography
              variant="body2"
              sx={{ color: "rgba(255, 255, 255, 0.85)", wordBreak: "break-all" }}
            >
              文件：{shareFileName}
            </Typography>
            <Box>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: "block", mb: 0.5 }}
              >
                有效期
              </Typography>
              <RadioGroup
                row
                value={shareExpiryMode}
                onChange={(e) => {
                  shareJustOpenedRef.current = true;
                  setShareExpiryMode(e.target.value as ShareExpiryMode);
                }}
              >
                <FormControlLabel
                  value="custom"
                  control={<Radio size="small" />}
                  label="自定义时长"
                />
                <FormControlLabel
                  value="permanent"
                  control={<Radio size="small" />}
                  label="永久有效"
                />
              </RadioGroup>
              {shareExpiryMode === "custom" && (
                <Stack direction="row" spacing={1.5} sx={{ mt: 1 }}>
                  <TextField
                    size="small"
                    type="number"
                    value={shareDurationValue}
                    onChange={(e) => setShareDurationValue(e.target.value)}
                    placeholder="输入时长"
                    inputProps={{
                      min: 1,
                      max: shareDurationUnit === "days" ? 3650 : 87600,
                      step: "any",
                    }}
                    sx={{ flex: 1 }}
                  />
                  <Select
                    size="small"
                    value={shareDurationUnit}
                    onChange={(e) => {
                      shareJustOpenedRef.current = true;
                      setShareDurationUnit(e.target.value as ShareDurationUnit);
                    }}
                    sx={{ minWidth: 105 }}
                  >
                    <MenuItem value="days">天</MenuItem>
                    <MenuItem value="hours">小时</MenuItem>
                  </Select>
                </Stack>
              )}
            </Box>
            <TextField
              fullWidth
              size="small"
              value={shareLoading ? "正在生成分享链接..." : shareUrl}
              onFocus={(e) => {
                if (!shareLoading && shareUrl) e.target.select();
              }}
              InputProps={{
                readOnly: true,
                sx: {
                  fontFamily: "monospace",
                  fontSize: "0.85rem",
                  backgroundColor: "rgba(255, 255, 255, 0.04)",
                  borderRadius: 2,
                },
              }}
            />
            {shareError ? (
              <Typography variant="caption" color="error">
                {shareError}
              </Typography>
            ) : shareLoading ? (
              <Typography variant="caption" color="text.secondary">
                正在签名生成分享链接...
              </Typography>
            ) : shareExpiryMode === "permanent" ? (
              <Typography variant="caption" color="text.secondary">
                永久有效 · 持有此链接的用户可直接预览或下载该文件
              </Typography>
            ) : shareExpiresAt ? (
              <Typography variant="caption" color="text.secondary">
                有效期至 {new Date(shareExpiresAt).toLocaleString()} ·
                到期后自动失效
              </Typography>
            ) : (
              <Typography variant="caption" color="text.secondary">
                持有此链接的用户可直接预览或下载该文件
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={handleCloseShareDialog}>关闭</Button>
          <Button
            variant="contained"
            disabled={shareLoading || Boolean(shareError) || !shareUrl}
            color={shareCopied ? "success" : "primary"}
            startIcon={
              shareCopied ? (
                <CheckIcon fontSize="small" />
              ) : (
                <ContentCopyIcon fontSize="small" />
              )
            }
            onClick={async () => {
              const copied = await copyTextToClipboard(shareUrl);
              if (copied) {
                setShareCopied(true);
                onNotify?.("分享链接已复制到剪贴板");
              } else {
                onError(new Error("自动复制失败，请手动选中链接复制"));
              }
            }}
          >
            {shareCopied ? "已复制" : "复制链接"}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

export default Main;
