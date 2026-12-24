import { detailText, prettyBody, type RequestDetail, type RequestSummary } from "../../src/commands.ts"

export function requestLabel(request: RequestSummary) {
    return `${request.method} ${request.path}`
}

export function documentName(request: RequestSummary) {
    const path = request.path.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)
    return [request.method, path, request.id.slice(-6)].filter((part) => part !== "").join(" ")
}

export function bodyExtension(contentType: string | null) {
    const type = (contentType ?? "").toLowerCase()
    if (type.includes("json")) return "json"
    if (type.includes("xml")) return "xml"
    return "txt"
}

export function comparableText(request: RequestDetail) {
    const headers = [...request.headers].sort((left, right) => left.name.toLowerCase().localeCompare(right.name.toLowerCase()))
    return detailText({ ...request, headers }).split("\n").filter((line, index) => index !== 1).join("\n")
}

export function bodyText(request: RequestDetail) {
    return prettyBody(request.body)
}

export function receivedText(receivedAt: string, now: Date) {
    const received = new Date(receivedAt)
    const time = received.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    return received.toDateString() === now.toDateString() ? time : `${received.toLocaleDateString(undefined, { day: "numeric", month: "short" })} ${time}`
}

export function replayTargetProblem(value: string) {
    try {
        const url = new URL(value.trim())
        return url.protocol === "http:" || url.protocol === "https:" ? undefined : "Use an http or https URL."
    } catch {
        return "Enter a full URL, such as http://localhost:3000/webhooks."
    }
}
