import React from "react";
import {
  Box,
  Grid,
  ListItemButton,
  ListItemIcon,
  ListItemText,
} from "@mui/material";
import MimeIcon from "./MimeIcon";
import { humanReadableSize } from "./app/utils";
import { buildShareFileUrl } from "./app/transfer";
import { ViewMode } from "./App";

export interface FileItem {
  key: string;
  size: number;
  uploaded: string;
  httpMetadata: { contentType: string };
  customMetadata?: { thumbnail?: string };
}

function extractFilename(key: string) {
  return key.split("/").pop();
}

export function encodeKey(key: string) {
  return key.split("/").map(encodeURIComponent).join("/");
}

export function isDirectory(file: FileItem) {
  return file.httpMetadata?.contentType === "application/x-directory";
}

function FileGrid({
  files,
  onCwdChange,
  multiSelected,
  onMultiSelect,
  emptyMessage,
  viewMode,
  currentUsername,
}: {
  files: FileItem[];
  onCwdChange: (newCwd: string) => void;
  multiSelected: string[] | null;
  onMultiSelect: (key: string) => void;
  emptyMessage?: React.ReactNode;
  viewMode: ViewMode;
  currentUsername?: string | null;
}) {
  return files.length === 0 ? (
    <>{emptyMessage}</>
  ) : (
    <Grid
      container
      spacing={1}
      sx={{
        paddingBottom: "48px",
        padding: 1,
        ...(viewMode === "list" && {
          width: "60vw",
          margin: "0 auto",
          backgroundColor: "rgba(23, 24, 36, 0.5)",
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
          border: "1px solid rgba(255, 255, 255, 0.08)",
          borderRadius: 3,
          boxShadow: "0 8px 32px 0 rgba(0, 0, 0, 0.37)",
        }),
      }}
    >
      {files.map((file) => (
        <Grid
          item
          key={file.key}
          xs={viewMode === "list" ? 12 : 6}
          sm={viewMode === "list" ? 12 : 4}
          md={viewMode === "list" ? 12 : 3}
          lg={viewMode === "list" ? 12 : 2}
          xl={viewMode === "list" ? 12 : 2}
        >
          <ListItemButton
            selected={multiSelected?.includes(file.key)}
            onClick={() => {
              if (multiSelected !== null) {
                onMultiSelect(file.key);
              } else if (isDirectory(file)) {
                onCwdChange(file.key + "/");
              } else {
                window.open(
                  buildShareFileUrl(file, currentUsername),
                  "_blank",
                  "noopener,noreferrer"
                );
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              onMultiSelect(file.key);
            }}
            sx={{
              userSelect: "none",
              borderRadius: 2,
              flexDirection: viewMode === "grid" ? "column" : "row",
              alignItems: "center",
              textAlign: viewMode === "grid" ? "center" : "left",
              padding: viewMode === "grid" ? 2 : 1,
              height: "100%",
            }}
          >
            <ListItemIcon
              sx={{
                minWidth: "auto",
                mr: viewMode === "list" ? 2 : 0,
                mb: viewMode === "grid" ? 1 : 0,
                "& svg": {
                  fontSize: viewMode === "grid" ? 56 : 32,
                },
              }}
            >
              {file.customMetadata?.thumbnail ? (
                <img
                  src={`/webdav/_$flaredrive$/thumbnails/${file.customMetadata.thumbnail}.png`}
                  alt={file.key}
                  style={{
                    width: viewMode === "grid" ? 56 : 36,
                    height: viewMode === "grid" ? 56 : 36,
                    objectFit: "cover",
                    borderRadius: 4,
                  }}
                />
              ) : (
                <MimeIcon contentType={file.httpMetadata.contentType} />
              )}
            </ListItemIcon>

            <ListItemText
              primary={extractFilename(file.key)}
              primaryTypographyProps={{
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                width: "100%",
                maxWidth: "100%",
              }}
              sx={{
                width: "100%",
                margin: 0,
                "& .MuiListItemText-secondary": {
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                },
              }}
              secondary={
                viewMode === "list" ? (
                  <React.Fragment>
                    <Box
                      sx={{
                        display: "inline-block",
                        minWidth: "160px",
                        marginRight: 1,
                      }}
                    >
                      {new Date(file.uploaded).toLocaleString()}
                    </Box>
                    {!isDirectory(file) && humanReadableSize(file.size)}
                  </React.Fragment>
                ) : (
                  <React.Fragment>
                    {!isDirectory(file)
                      ? humanReadableSize(file.size)
                      : "\u00A0"}
                  </React.Fragment>
                )
              }
            />
          </ListItemButton>
        </Grid>
      ))}
    </Grid>
  );
}

export default FileGrid;
