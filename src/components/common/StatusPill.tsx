import type { BedStatus, GroupStatus } from "../../domain/enums/status";
import { bedStatusLabel, groupStatusLabel } from "../../domain/enums/status";

type Props = { kind: "bed"; status: BedStatus } | { kind?: "group"; status: GroupStatus };

export default function StatusPill(props: Props) {
  const label = props.kind === "bed" ? bedStatusLabel[props.status] : groupStatusLabel[props.status];
  return <span className={`status-pill ${props.status.toLowerCase()}`}>{label}</span>;
}
