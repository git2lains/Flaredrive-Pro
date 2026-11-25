import {
  IconButton,
  InputBase,
  Menu,
  MenuItem,
  Toolbar,
  ListItemIcon,
  ListItemText,
  Tooltip,
  Box,
  Typography,
  Chip,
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
} from "@mui/icons-material";

import { SortField, SortOrder, ViewMode } from "./App";
import { DriveSessionUser } from "./app/transfer";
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
  onOpenCenter: () => void;
}) {
  const [sortAnchorEl, setSortAnchorEl] = useState<null | HTMLElement>(null);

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

        {sessionUser?.permission !== "RO" && (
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
      </Box>
    </Toolbar>
  );
}

export default Header;
