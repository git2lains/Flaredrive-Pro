import {
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  InputBase,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Toolbar,
  Tooltip,
  Typography,
} from "@mui/material";
import { useState } from "react";
import {
  ArrowUpward,
  ArrowDownward,
  Sort as SortIcon,
  GridView as ViewIcon,
  ViewList as ListIcon,
  CloudUpload as UploadIcon,
  AdminPanelSettings as AdminPanelSettingsIcon,
  Login as LoginIcon,
  Logout as LogoutIcon,
  PersonOutline as PersonOutlineIcon,
} from "@mui/icons-material";

import { SortField, SortOrder, ViewMode } from "./App";
import { DriveSessionUser } from "./app/transfer";
import { useTransferQueue } from "./app/transferQueue";
import { humanReadableSize } from "./app/utils";

function Header({
  search,
  onSearchChange,
  setShowProgressDialog,
  sortField,
  sortOrder,
  onSortChange,
  viewMode,
  onViewChange,
  sessionUser,
  publicRead,
  loginAvailable,
  onRequestLogin,
  onLogout,
  onOpenCenter,
}: {
  search: string;
  onSearchChange: (newSearch: string) => void;
  setShowProgressDialog: (show: boolean) => void;
  sortField: SortField;
  sortOrder: SortOrder;
  onSortChange: (field: SortField, order: SortOrder) => void;
  viewMode: ViewMode;
  onViewChange: (mode: ViewMode) => void;
  sessionUser: DriveSessionUser | null;
  publicRead?: boolean;
  loginAvailable?: boolean;
  onRequestLogin?: () => void;
  onLogout?: () => Promise<void> | void;
  onOpenCenter: () => void;
}) {
  const [sortAnchorEl, setSortAnchorEl] = useState<null | HTMLElement>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const transferQueue = useTransferQueue();

  const hasActiveUploads = transferQueue.some(
    (t) => t.status === "pending" || t.status === "in-progress"
  );
  const isReadOnly = sessionUser
    ? sessionUser.permission === "RO"
    : Boolean(publicRead);

  const executeLogout = async () => {
    if (!onLogout || loggingOut) return;
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
      setLogoutConfirmOpen(false);
    }
  };

  const handleLogoutClick = () => {
    if (hasActiveUploads) {
      setLogoutConfirmOpen(true);
      return;
    }
    void executeLogout();
  };

  const sortOptions: { label: string; value: SortField }[] = [
    { label: "按名称", value: "name" },
    { label: "按时间", value: "time" },
    { label: "按文件大小", value: "size" },
    { label: "按类型", value: "type" },
  ];

  const handleSortClick = (field: SortField) => {
    if (sortField === field) {
      onSortChange(field, sortOrder === "asc" ? "desc" : "asc");
    } else {
      onSortChange(field, "asc");
    }
    setSortAnchorEl(null);
  };

  const quotaTooltip = sessionUser
    ? sessionUser.quotaBytes
      ? `当前账号: ${sessionUser.username} (${
          sessionUser.permission === "RO" ? "只读" : "读写"
        }) · 已用 ${humanReadableSize(
          sessionUser.usedBytes
        )} / ${humanReadableSize(sessionUser.quotaBytes)}`
      : `当前账号: ${sessionUser.username} · 已用 ${humanReadableSize(
          sessionUser.usedBytes
        )} (不限配额)`
    : "";

  return (
    <Toolbar
      disableGutters
      sx={{
        padding: 1,
        display: "flex",
        justifyContent: "space-between",
        gap: 2,
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1.2,
          flex: 1,
          pl: 1,
          minWidth: 0,
        }}
      >
        <img src="/logo144.png" alt="logo" style={{ width: 28, height: 28 }} />
        <Typography variant="subtitle1" fontWeight="bold" noWrap>
          R2网盘
        </Typography>
        {sessionUser?.permission === "RO" && (
          <Tooltip title={quotaTooltip}>
            <Chip
              label="只读"
              size="small"
              sx={{
                height: 20,
                fontSize: "0.7rem",
                color: "#ffb74d",
                backgroundColor: "rgba(255, 159, 67, 0.14)",
                border: "1px solid rgba(255, 159, 67, 0.35)",
              }}
            />
          </Tooltip>
        )}
      </Box>

      <InputBase
        size="small"
        placeholder="在当前目录下搜索..."
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        sx={{
          width: "40%",
          maxWidth: "600px",
          minWidth: "180px",
          backgroundColor: (theme) =>
            theme.palette.mode === "dark"
              ? "rgba(255, 255, 255, 0.06)"
              : "rgba(255, 255, 255, 0.6)",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
          border: "1px solid rgba(255, 255, 255, 0.1)",
          boxShadow: "inset 0 0 8px rgba(255, 255, 255, 0.02)",
          borderRadius: "999px",
          padding: "8px 16px",
          transition: "all 0.3s ease",
          "&:focus-within": {
            backgroundColor: "rgba(255, 255, 255, 0.1)",
            boxShadow: "0 0 12px rgba(107, 124, 255, 0.4)",
            border: "1px solid rgba(107, 124, 255, 0.5)",
          },
        }}
      />

      <Box
        sx={{
          display: "flex",
          flex: 1,
          justifyContent: "flex-end",
          alignItems: "center",
          gap: 0.5,
          pr: 1,
        }}
      >
        <Tooltip title={viewMode === "grid" ? "切换为列表" : "切换为网格"}>
          <IconButton
            color="inherit"
            onClick={() => onViewChange(viewMode === "grid" ? "list" : "grid")}
          >
            {viewMode === "list" ? <ListIcon /> : <ViewIcon />}
          </IconButton>
        </Tooltip>

        <Tooltip title="排序方式">
          <IconButton
            color="inherit"
            onClick={(e) => setSortAnchorEl(e.currentTarget)}
          >
            <SortIcon />
          </IconButton>
        </Tooltip>
        <Menu
          anchorEl={sortAnchorEl}
          open={Boolean(sortAnchorEl)}
          onClose={() => setSortAnchorEl(null)}
        >
          {sortOptions.map((opt) => (
            <MenuItem
              key={opt.value}
              onClick={() => handleSortClick(opt.value)}
            >
              <ListItemText>{opt.label}</ListItemText>
              {sortField === opt.value && (
                <ListItemIcon sx={{ minWidth: "auto", ml: 2 }}>
                  {sortOrder === "asc" ? (
                    <ArrowUpward fontSize="small" />
                  ) : (
                    <ArrowDownward fontSize="small" />
                  )}
                </ListItemIcon>
              )}
            </MenuItem>
          ))}
        </Menu>

        {!isReadOnly && (
          <Tooltip title={quotaTooltip || "上传任务"}>
            <IconButton
              color="inherit"
              onClick={() => setShowProgressDialog(true)}
            >
              <UploadIcon />
            </IconButton>
          </Tooltip>
        )}

        {(!sessionUser || sessionUser.role === "admin") && (
          <Tooltip title="多用户控制中心 (/center)">
            <IconButton color="inherit" onClick={onOpenCenter}>
              <AdminPanelSettingsIcon />
            </IconButton>
          </Tooltip>
        )}

        {sessionUser ? (
          <>
            <Tooltip title={quotaTooltip}>
              <Chip
                icon={
                  <PersonOutlineIcon
                    sx={{ fontSize: "16px !important", color: "#b7b0ff !important" }}
                  />
                }
                label={sessionUser.username}
                size="small"
                sx={{
                  display: { xs: "none", md: "inline-flex" },
                  height: 30,
                  px: 0.4,
                  ml: 0.5,
                  borderRadius: 999,
                  fontWeight: 600,
                  backgroundColor: "rgba(255, 255, 255, 0.06)",
                  border: "1px solid rgba(255, 255, 255, 0.12)",
                  color: "#fff",
                }}
              />
            </Tooltip>

            {onLogout && (
              <>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={loggingOut}
                  startIcon={<LogoutIcon fontSize="small" />}
                  onClick={handleLogoutClick}
                  sx={{
                    display: { xs: "none", sm: "inline-flex" },
                    ml: 0.5,
                    borderRadius: 2,
                    px: 1.4,
                    py: 0.45,
                    fontSize: "0.8rem",
                    fontWeight: 600,
                    whiteSpace: "nowrap",
                    textTransform: "none",
                    color: "#ff6b6b",
                    borderColor: "rgba(255, 107, 107, 0.32)",
                    backgroundColor: "rgba(255, 107, 107, 0.08)",
                    "&:hover": {
                      borderColor: "rgba(255, 107, 107, 0.55)",
                      backgroundColor: "rgba(255, 107, 107, 0.18)",
                    },
                  }}
                >
                  退出登录
                </Button>

                <Tooltip title="退出登录">
                  <span>
                    <IconButton
                      size="small"
                      disabled={loggingOut}
                      onClick={handleLogoutClick}
                      sx={{
                        display: { xs: "inline-flex", sm: "none" },
                        ml: 0.5,
                        color: "#ff6b6b",
                        border: "1px solid rgba(255, 107, 107, 0.32)",
                        backgroundColor: "rgba(255, 107, 107, 0.08)",
                        "&:hover": {
                          backgroundColor: "rgba(255, 107, 107, 0.18)",
                        },
                      }}
                    >
                      <LogoutIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              </>
            )}
          </>
        ) : (
          publicRead &&
          loginAvailable &&
          onRequestLogin && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<LoginIcon fontSize="small" />}
              onClick={onRequestLogin}
              sx={{
                ml: 0.5,
                borderRadius: 2,
                px: 1.4,
                py: 0.45,
                fontSize: "0.8rem",
                fontWeight: 600,
                whiteSpace: "nowrap",
                textTransform: "none",
                color: "#b7b0ff",
                borderColor: "rgba(138, 128, 255, 0.35)",
                backgroundColor: "rgba(115, 103, 240, 0.12)",
                "&:hover": {
                  borderColor: "#b7b0ff",
                  backgroundColor: "rgba(115, 103, 240, 0.22)",
                },
              }}
            >
              登录
            </Button>
          )
        )}
      </Box>

      <Dialog
        open={logoutConfirmOpen}
        onClose={() => !loggingOut && setLogoutConfirmOpen(false)}
      >
        <DialogTitle>确认退出登录</DialogTitle>
        <DialogContent>
          <DialogContentText>
            当前有正在进行的上传任务，退出登录将中断未完成的上传。确定要退出当前账号吗？
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            disabled={loggingOut}
            onClick={() => setLogoutConfirmOpen(false)}
          >
            取消
          </Button>
          <Button color="error" disabled={loggingOut} onClick={executeLogout}>
            确认退出
          </Button>
        </DialogActions>
      </Dialog>
    </Toolbar>
  );
}

export default Header;
