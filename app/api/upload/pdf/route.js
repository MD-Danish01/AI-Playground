import { NextResponse } from "next/server";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

function isPdfFile(file) {
  if (!file || typeof file === "string") return false;
  const name = String(file.name || "").toLowerCase();
  return file.type === "application/pdf" || name.endsWith(".pdf");
}

export async function POST(request) {
  try {
    const ragServerUrl = process.env.RAG_SERVER_URL?.trim().replace(/\/+$/, "");
    if (!ragServerUrl) {
      return NextResponse.json(
        { error: "RAG_SERVER_URL is not configured in environment variables" },
        { status: 500 },
      );
    }

    const incomingFormData = await request.formData();
    const pdfFile = incomingFormData.get("file");
    const chatId = String(incomingFormData.get("chatId") || "").trim();

    if (!isPdfFile(pdfFile)) {
      return NextResponse.json(
        { error: "A valid PDF file is required in the 'file' field" },
        { status: 400 },
      );
    }

    if (!chatId) {
      return NextResponse.json(
        { error: "chatId is required" },
        { status: 400 },
      );
    }

    const outgoingFormData = new FormData();
    outgoingFormData.append("file", pdfFile, pdfFile.name || "document.pdf");
    outgoingFormData.append("chatId", chatId);

    const upstreamResponse = await fetch(`${ragServerUrl}/upload/pdf`, {
      method: "POST",
      body: outgoingFormData,
    });

    const contentType = upstreamResponse.headers.get("content-type") || "";
    const payload = contentType.includes("application/json")
      ? await upstreamResponse.json().catch(() => null)
      : await upstreamResponse.text().catch(() => "");

    if (!upstreamResponse.ok) {
      const errorMessage =
        (typeof payload === "object" && payload?.error) ||
        (typeof payload === "object" && payload?.message) ||
        (typeof payload === "string" && payload) ||
        `RAG server error: ${upstreamResponse.status}`;

      return NextResponse.json(
        { error: errorMessage, details: payload },
        { status: upstreamResponse.status },
      );
    }

    return NextResponse.json(
      typeof payload === "object" && payload !== null
        ? payload
        : { message: payload || "PDF uploaded successfully" },
      { status: upstreamResponse.status },
    );
  } catch (error) {
    console.error("Error proxying PDF upload to RAG server:", error);
    return NextResponse.json(
      {
        error:
          error?.message || "Failed to connect to RAG server for PDF upload",
      },
      { status: 502 },
    );
  }
}
