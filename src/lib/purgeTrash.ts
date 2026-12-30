import { unlink } from "node:fs/promises";
import path from "node:path";
import { prisma } from "./db";

// Keep the key until unlink succeeds so maintenance can retry a failed or interrupted removal.
export async function removePurgedAudio(key: string) {
  if (!key || key === "." || key === ".." || path.basename(key) !== key) return;
  if (!await prisma.meeting.count({ where: { audioObjectKey:key, status:{ not:"PURGED" } } })) {
    try {
      await unlink(path.join(process.cwd(),"data","uploads",key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return;
    }
  }
  await prisma.meeting.updateMany({ where:{ status:"PURGED", audioObjectKey:key }, data:{audioObjectKey:""} });
}

export async function purgeTrash(owner: string, items: {id:string; archivedAt:string}[]) {
  const versions = new Map(items.map(item=>[item.id,item.archivedAt]));
  if (!versions.size || versions.size !== items.length) return false;
  const keys = await prisma.$transaction(async tx => {
    const ids = [...versions.keys()];
    const rows = await tx.meeting.findMany({
      where: {
        id:{in:ids}, userId:owner, archivedAt:{not:null},
        status:{in:["DONE","BRIEF_READY","PREVIEW_DONE","PREVIEW_EXPIRED","PREVIEW_LIMIT","ERROR","FAILED","QUOTA_REQUIRED","SPEAKER_REVIEW"]},
        OR:[{deliveryStatus:null},{deliveryStatus:{in:["FAILED","SENT"]}}],
        repairTasks:{none:{status:{in:["PENDING","RUNNING"]}}},
        checkouts:{none:{confirmedAt:null,failedAt:null}},
        refund:{isNot:{state:{not:"SUCCEEDED"}}},
      },
      select:{id:true,archivedAt:true,audioObjectKey:true,trialState:true},
    });
    if (rows.length !== ids.length || rows.some(r=>r.archivedAt?.toISOString() !== versions.get(r.id) || r.trialState==="RESERVED" || r.trialState==="CREDIT" || r.trialState==="PRO_RETRY")) return null;
    const where = {meetingId:{in:ids}};
    await tx.meetingShare.deleteMany({where});
    await tx.privateNote.deleteMany({where});
    await tx.libraryEntry.deleteMany({where});
    await tx.repairPatch.deleteMany({where});
    await tx.repairTask.deleteMany({where});
    await tx.transcript.deleteMany({where});
    await tx.minutes.deleteMany({where});
    // Preserve billing, quota and trial history without retaining access or meeting content.
    await tx.meeting.updateMany({where:{id:{in:ids}},data:{
      status:"PURGED", userId:null, guestId:null, favorite:false, audioFilename:"", title:"",
      meetingAt:new Date(0), location:null, attendees:[], attendeesRaw:null, meetingBackground:null,
      recognitionTerms:null, audioHash:null, uploadId:null, error:null, resultEmail:null,
      deliveryNextAt:null, deliveryStatus:null, pendingLanguage:null, pendingSpeakerCount:null,
    }});
    return rows.map(r=>r.audioObjectKey);
  });
  if (!keys) return false;
  for (const key of new Set(keys)) await removePurgedAudio(key);
  return true;
}
