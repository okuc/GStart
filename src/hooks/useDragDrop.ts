import { useCallback, useState } from "react";

interface DragDropOptions {
  onDrop: (files: File[]) => void;
  accept?: string[];
}

export function useDragDrop({ onDrop, accept }: DragDropOptions) {
  const [isDragging, setIsDragging] = useState(false);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);

      const files = Array.from(e.dataTransfer.files);

      if (accept && accept.length > 0) {
        const filtered = files.filter((file) =>
          accept.some((ext) => file.name.toLowerCase().endsWith(ext))
        );
        onDrop(filtered);
      } else {
        onDrop(files);
      }
    },
    [onDrop, accept]
  );

  return {
    isDragging,
    dragHandlers: {
      onDragEnter: handleDragEnter,
      onDragLeave: handleDragLeave,
      onDragOver: handleDragOver,
      onDrop: handleDrop,
    },
  };
}
