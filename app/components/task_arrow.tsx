import { useId } from "react";
import "./task_arrow.css";

const arrow = (
    <>
        <line x1="6" y1="12" x2="100%" y2="12" transform="translate(-3 0)" />
        <path d="M-17.25 3L-3 12L-17.25 21" style={{ transform: "translateX(100%)" }} />
    </>
);

export default function TaskArrow({ state }: { state: "waiting" | "completed" | "failed" }) {
    const trailId = useId();

    return (
        <svg
            className="task-arrow"
            data-state={state}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <g className="task-arrow-base">{arrow}</g>
            {state === "waiting" && (
                <g className="task-arrow-glow">
                    <defs>
                        <mask
                            id={`${trailId}-mask`}
                            maskUnits="userSpaceOnUse"
                            x="0"
                            y="0"
                            width="100%"
                            height="24"
                            stroke="white"
                        >
                            {arrow}
                        </mask>
                        <linearGradient id={trailId}>
                            <stop offset="0%" stopColor="currentColor" stopOpacity="0" />
                            <stop offset="50%" stopColor="currentColor" stopOpacity="0.45" />
                            <stop offset="75%" stopColor="currentColor" />
                            <stop offset="86%" stopColor="var(--mui-palette-secondary-light)" />
                            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    <g mask={`url(#${trailId}-mask)`}>
                        <rect
                            className="task-arrow-trail"
                            width="64"
                            height="24"
                            stroke="none"
                            fill={`url(#${trailId})`}
                        />
                    </g>
                </g>
            )}
        </svg>
    );
}
