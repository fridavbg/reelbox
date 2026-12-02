"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  filterFromURLSearchParams,
  filterHref,
} from "@/lib/saves/saves-filter";
import { BACK_TO_SAVES } from "@/lib/saves/saves-text";
import styles from "./BackToSaves.module.scss";

/**
 * "← Back to saves", the way back to the grid from the other signed-in
 * pages. From a save's page it keeps the filter the save was opened from:
 * the card's link carries it in the URL. A client component, since the
 * not-found page gets no search params of its own.
 *
 * @returns The link.
 */
export function BackToSaves() {
  const filter = filterFromURLSearchParams(useSearchParams());
  return (
    <Link href={filterHref(filter)} className={styles.back}>
      {BACK_TO_SAVES}
    </Link>
  );
}
