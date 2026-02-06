import { Client } from "@notionhq/client";
import formidable from "formidable";
import fs from "fs";
import { put } from "@vercel/blob";

export const config = { api: { bodyParser: false } };

const notion = new Client({ auth: process.env.NOTION_TOKEN });

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const form = formidable({ maxFileSize: 15 * 1024 * 1024 });

  try {
    const [fields, files] = await form.parse(req);

    const receipt = files.receipt?.[0];
    if (!receipt) return res.status(400).json({ error: "Receipt photo is required." });

    const project = (fields.project?.[0] || "").trim();
    const category = (fields.category?.[0] || "").trim();
    const vendor = (fields.vendor?.[0] || "").trim();
    const amountRaw = (fields.amount?.[0] || "").trim();
    const expenseDate = (fields.expenseDate?.[0] || "").trim();
    const paymentMethod = (fields.paymentMethod?.[0] || "").trim();
    const notes = (fields.notes?.[0] || "").trim();
    const submittedBy = (fields.submittedBy?.[0] || "").trim();

    if (!project || !category || !vendor || !amountRaw || !expenseDate || !paymentMethod) {
      return res.status(400).json({ error: "Missing required fields." });
    }

    const amount = Number(amountRaw);
    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: "Amount must be a positive number." });
    }

    // Upload receipt image to Vercel Blob -> public URL
    const fileBuffer = fs.readFileSync(receipt.filepath);
    const safeName = `receipts/${Date.now()}-${(receipt.originalFilename || "receipt").replace(/\s+/g, "_")}`;

    const blob = await put(safeName, fileBuffer, {
      access: "public",
      contentType: receipt.mimetype || "image/jpeg",
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });

    const receiptUrl = blob.url;

    // Create Notion row
    const page = await notion.pages.create({
      parent: { database_id: process.env.NOTION_DATABASE_ID },
      properties: {
        "Expense ID": { title: [{ text: { content: `Expense - ${expenseDate}` } }] },
        "Project": { rich_text: [{ text: { content: project } }] },
        "Category": { select: { name: category } },
        "Vendor": { rich_text: [{ text: { content: vendor } }] },
        "Amount": { number: amount },
        "Expense Date": { date: { start: expenseDate } },
        "Payment Method": { select: { name: paymentMethod } },
        "Notes": { rich_text: [{ text: { content: notes } }] },
        "Submitted By": { rich_text: [{ text: { content: submittedBy || "Unknown" } }] },
        "Status": { select: { name: "New" } },
        "Receipt Photo URL": { url: receiptUrl },
      },
    });

    // Add image block for easy viewing
    await notion.blocks.children.append({
      block_id: page.id,
      children: [
        { object: "block", type: "image", image: { type: "external", external: { url: receiptUrl } } }
      ],
    });

    return res.status(200).json({ success: true, receiptUrl });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "Failed to submit expense." });
  }
}
