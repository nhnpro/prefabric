import { useState } from "react";
import { Button } from "@/ui";
import type { EditorInput } from "@/workbench/contributions";
import styles from "./MacroExpansion.module.css";

export interface MacroExpansionData {
  name: string;
  expansion: string;
}

export function MacroExpansionView({ input }: { input: EditorInput }) {
  const data = (input.data ?? { name: input.key, expansion: "" }) as MacroExpansionData;
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(data.expansion).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className={styles.root}>
      <div className={styles.header}>
        <span className={styles.title}>{data.name}</span>
        <Button size="small" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre className={styles.body}>{data.expansion}</pre>
    </div>
  );
}
