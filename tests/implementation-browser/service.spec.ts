import { createHarborSessionToken } from "../../src/lib/harbor-console/session";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { PrismaClient, RoleKey } from "@prisma/client";
import { SignJWT } from "jose";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { assertDisposableDatabaseUrl } from "../../src/lib/verify/database-target";
import { applyFacilitySubscription } from "../../src/lib/billing/apply-stripe-event";
import type { FacilitySession } from "../../src/lib/auth";
const url=process.env.ONBOARDING_TEST_DATABASE_URL;if(url)assertDisposableDatabaseUrl(url);
test.skip(!url,"Requires explicit isolated database and matching production build.");
const db=new PrismaClient({datasources:{db:{url}}});const baseURL=process.env.ONBOARDING_BROWSER_BASE_URL||"http://127.0.0.1:55476";
test.afterAll(async()=>db.$disconnect());
async function sign(session: Record<string,unknown>){return new SignJWT({ ...session, deviceSessionId: randomUUID() }).setProtectedHeader({alg:"HS256"}).setJti(randomUUID()).setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(process.env.AUTH_SECRET));}
async function fixture(roleKey:RoleKey="FACILITY_ADMINISTRATOR"){
  const id=randomUUID();for(const key of Object.values(RoleKey))await db.role.upsert({where:{key},create:{key,name:key},update:{}});
  const role=await db.role.findUniqueOrThrow({where:{key:roleKey}});
  const org=await db.organization.create({data:{name:`ONB05 browser ${id}`,organizationType:"LONG_TERM_CARE"}});
  const facility=await db.facility.create({data:{displayName:"VSSYL service customer",organizationId:org.id,timezone:"America/New_York"}});
  await applyFacilitySubscription({facilityId:facility.id,status:"ACTIVE",departmentKeys:["DIETARY","PLANT"]},db);
  const departments=await db.department.findMany({where:{facilityId:facility.id}}),plant=departments.find(d=>d.key==="PLANT")!,dietary=departments.find(d=>d.key==="DIETARY")!;
  const user=await db.user.create({data:{facilityId:facility.id,primaryDepartmentId:plant.id,roleId:role.id,email:`admin-${id}@example.com`,displayName:"Import Administrator",passwordHash:"unused-cookie-fixture",emailVerifiedAt:new Date()}});
  await db.userFacilityAccess.create({data:{facilityId:facility.id,userId:user.id,rolePeriods:{create:{roleKey,startsAt:new Date("2020-01-01")}}}});
  await db.employee.create({data:{facilityId:facility.id,userId:user.id,email:user.email,firstName:"Import",lastName:"Administrator",roleType:roleKey,employmentType:"FULL_TIME",primaryDepartmentId:plant.id}});
  const floor=await db.unit.create({data:{facilityId:facility.id,name:"Floor 1",unitType:"OTHER",hierarchyRole:"FLOOR"}});
  const unit=await db.unit.create({data:{facilityId:facility.id,name:"Shared Wing",unitType:"OTHER",hierarchyRole:"NEIGHBORHOOD",parentUnitId:floor.id}});
  const room=await db.unitSpace.create({data:{facilityId:facility.id,unitId:unit.id,name:"Shared Room",spaceType:"SERVICE_AREA"}});
  const session={uid:user.id,authKind:"user",authMethod:"PASSWORD",scopeKind:"facility",role:roleKey,facilityId:facility.id,primaryDepartmentId:plant.id,name:user.displayName,email:user.email,sessionVersion:0} as FacilitySession;
  const email=`casey-${id}@example.com`,csv=`email,firstName,lastName,roleType,employmentType,primaryDepartment\n${email},Casey,Worker,STAFF,PART_TIME,DIETARY\n`;
  return {facility,user,plant,dietary,unit,room,session,token:await sign(session),email,csv};
}
async function login(context:BrowserContext,token:string){await context.addCookies([{name:"ltc_session",value:token,url:baseURL,httpOnly:true,sameSite:"Lax"}]);}
async function staffLogin(context:BrowserContext,role:"OWNER"|"MEMBER"="OWNER"){
 const staff=await db.platformStaff.create({data:{email:`service-${randomUUID()}@example.com`,displayName:"Implementation Owner",passwordHash:"unused-fixture",role}});
 await context.addCookies([{name:"harbor_session",value:await createHarborSessionToken({uid:staff.id,email:staff.email,name:staff.displayName,staffRole:staff.role,sessionVersion:staff.sessionVersion}),url:baseURL,httpOnly:true,sameSite:"Lax"}]);return staff;
}
const serviceForm=(page:Page,label:string)=>page.getByRole("button",{name:label,exact:true}).locator("..");
async function request(page:Page){await page.goto("/admin/billing/implementation");const form=serviceForm(page,"Request assisted engagement");await form.getByLabel("Food and Nutrition").check();await form.getByLabel("Facility Plant Operations").check();await form.getByLabel("Deliverables, one per line").fill("Map workforce and review actual import results\nConfiguration and training handoff");await form.getByRole("button").click();await expect(page).toHaveURL(/engagement=/);return new URL(page.url()).searchParams.get("engagement")!;}
async function claimAndQuote(page:Page,facilityId:string,id:string,waiver=true){await page.goto(`/console/customers/${facilityId}/implementation?engagement=${id}`);await page.getByRole("button",{name:"Assign responsible staff",exact:true}).click();await expect(page.getByText("Responsible staff: Implementation Owner",{exact:true})).toBeVisible();const quote=serviceForm(page,"Issue scope and quote");if(waiver)await quote.getByLabel("Owner waiver reason (entire order, optional)").fill("Owner approved this engagement as customer service recovery");await quote.getByRole("button").click();await expect(page.getByTestId("service-order")).toContainText(waiver?"USD $0.00":"USD $2000.00");}
async function approve(page:Page,id:string){await page.goto(`/admin/billing/implementation?engagement=${id}`);await page.getByLabel("I approve these Departments, deliverables and this one-time price.").check();await page.getByRole("button",{name:"Approve exact scope and one-time price",exact:true}).click();await expect(page.getByTestId("service-order")).toContainText(/WAIVED|APPROVED/);}
for(const width of [1280,768])test(`scoped service request, customer work receipts and customer delivered/deferred handoff at ${width}px`,async({page,context,browser})=>{
 const f=await fixture();await login(context,f.token);await page.setViewportSize({width,height:1024});const errors:string[]=[];page.on("pageerror",e=>errors.push(e.message));const id=await request(page);
 const staffContext=await browser.newContext({baseURL,viewport:{width,height:1024}}),staff=await staffLogin(staffContext),consolePage=await staffContext.newPage();consolePage.on("pageerror",e=>errors.push(e.message));await claimAndQuote(consolePage,f.facility.id,id);await approve(page,id);
 // Original-file custody is exercised honestly with production private storage intentionally disabled.
 const source=serviceForm(page,"Receive existing source file");await source.getByLabel("Original source file").setInputFiles({name:"existing-roster.xlsx",mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("customer original - never parsed as XLSX")});const before=await db.employee.count({where:{facilityId:f.facility.id}});await source.getByRole("button",{name:"Receive existing source file",exact:true}).click();await expect(page.getByText(/existing-roster.xlsx.*STORAGE_UNAVAILABLE/).first()).toBeVisible();expect(await db.employee.count({where:{facilityId:f.facility.id}})).toBe(before);
 await consolePage.reload();const mapping=serviceForm(consolePage,"Record mapping decision");await mapping.getByLabel("Mapping, cleanup and unresolved questions").fill("Prepared customer-approved CSV manually; original file remains unavailable until a real scan. Map email and Department references without credential changes.");await mapping.getByRole("button").click();await expect(mapping.getByRole("status")).toContainText("Saved");
 // The Facility Administrator executes and shares their own ONB-04 receipts.
 await page.goto("/employees/bulk-setup");await page.getByLabel("CSV dataset").selectOption("workforce");await page.getByLabel("CSV file",{exact:true}).setInputFiles({name:"mapped.csv",mimeType:"text/csv",buffer:Buffer.from(f.csv)});await page.getByRole("button",{name:"Preview CSV — no mutations"}).click();await expect(page.getByRole("heading",{name:/^Review /})).toBeVisible();await page.getByRole("button",{name:"Confirm reviewed import (up to 25 rows)",exact:true}).click();await expect(page.getByTestId("setup-import-results").getByLabel("Outcome counts")).toContainText("committed: 1");
 const batch=await db.setupImportBatch.findFirstOrThrow({where:{facilityId:f.facility.id,actorUserId:f.user.id},orderBy:{createdAt:"desc"}});expect(batch.actorStaffId).toBeNull();
 await page.goto(`/admin/billing/implementation?engagement=${id}`);
 const share=serviceForm(page,"Share my import receipts");await share.getByLabel("Confirmed ONB-04 batch ID").fill(batch.id);await share.getByRole("checkbox").check();await share.getByRole("button").click();await expect(share.getByRole("status")).toContainText("Saved");
 await consolePage.reload();
 const delivery=serviceForm(consolePage,"Record delivery evidence");for(const stage of ["MAPPING","IMPORT_REVIEW","CONFIGURATION","TRAINING","HANDOFF"]){await delivery.getByLabel("Stage").selectOption(stage);await delivery.getByLabel("Outcome").selectOption(stage==="TRAINING"?"DEFERRED":"DELIVERED");await delivery.getByLabel("Specific evidence / deferred work and reason").fill(stage==="TRAINING"?"Customer requested training next week; retained as an explicit deferred item":"Customer reviewed the actual canonical Build configuration and attributed import receipt");await delivery.getByRole("button").click();await expect(delivery.getByRole("status")).toContainText("Saved");await expect.poll(async()=>await db.implementationEvent.count({where:{engagementId:id,kind:"DELIVERY",data:{path:["stage"],equals:stage}}})).toBe(1);}
 await page.reload();await expect(page.getByText(/executed by user/)).toBeVisible();await expect(page.getByText(/TRAINING: DEFERRED/)).toBeVisible();await page.getByRole("checkbox",{name:/I reviewed delivered work/}).check();await page.getByRole("button",{name:"Accept reviewed handoff",exact:true}).click();await expect(page.getByText("Customer accepted the handoff.",{exact:false})).toBeVisible();
 const accepted=await db.implementationEngagement.findUniqueOrThrow({where:{id}});expect(accepted.acceptedByUserId).toBe(f.user.id);expect(await db.user.count({where:{id:staff.id}})).toBe(0);expect((await db.employee.findFirstOrThrow({where:{facilityId:f.facility.id,email:f.email}})).pinDigest).toBeNull();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);await mkdir("tmp/onb05-browser",{recursive:true});await page.screenshot({path:`tmp/onb05-browser/handoff-${width}.png`,fullPage:true});expect(errors).toEqual([]);await staffContext.close();
});
test("non-waived approval survives unconfigured payment and response recovery; new engagement is separate",async({page,context,browser})=>{
 const f=await fixture();await login(context,f.token);const id=await request(page),staffContext=await browser.newContext({baseURL}),staffPage=await staffContext.newPage();await staffLogin(staffContext);await claimAndQuote(staffPage,f.facility.id,id,false);await approve(page,id);
 await page.getByRole("button",{name:"Pay / safely resume stored checkout",exact:true}).click();await expect(serviceForm(page,"Pay / safely resume stored checkout").getByRole("alert")).toContainText("Stripe is not configured");expect(await db.implementationPaymentAttempt.count({where:{order:{engagementId:id}}})).toBe(0);
 await page.reload();await expect(page.getByTestId("service-order")).toContainText("APPROVED");await page.getByRole("button",{name:"Reconcile current service payment",exact:true}).click();await expect(serviceForm(page,"Reconcile current service payment").getByRole("alert")).toContainText("Stripe is not configured");
 await page.goto(`/admin/billing/implementation?engagement=${id}&payment=return`);await expect(page.getByTestId("service-order")).toContainText("APPROVED");expect(await db.implementationOrder.count({where:{engagementId:id}})).toBe(1);
 const later=await request(page);expect(later).not.toBe(id);await claimAndQuote(staffPage,f.facility.id,later,false);expect((await db.implementationOrder.findFirstOrThrow({where:{engagementId:later}})).amountCents).toBe(200000);await staffContext.close();
});
test("stale customer quote approval is blocked with corrected scope visible after reload",async({page,context,browser})=>{
 const f=await fixture();await login(context,f.token);const id=await request(page),staffContext=await browser.newContext({baseURL}),staffPage=await staffContext.newPage();await staffLogin(staffContext);await claimAndQuote(staffPage,f.facility.id,id,false);await page.goto(`/admin/billing/implementation?engagement=${id}`);
 const quote=serviceForm(staffPage,"Issue scope and quote");await quote.getByLabel("Facility Plant Operations").uncheck();await quote.getByRole("button").click();await expect(staffPage.getByTestId("service-order")).toContainText("USD $1500.00");await page.getByRole("checkbox",{name:/I approve these Departments/}).check();await page.getByRole("button",{name:"Approve exact scope and one-time price",exact:true}).click();await expect(serviceForm(page,"Approve exact scope and one-time price").getByRole("alert")).toContainText("Quote changed");await page.reload();await expect(page.getByTestId("service-order")).toContainText("USD $1500.00");await staffContext.close();
});
test("denied roles, unrelated participants and Facility switching cannot reveal service receipts or private originals",async({page,context})=>{
 const f=await fixture();await login(context,f.token);const id=await request(page);const other=await fixture();await login(context,other.token);await page.goto(`/admin/billing/implementation?engagement=${id}`);await expect(page.getByRole("alert").filter({hasText:"could not be read"})).toContainText("could not be read");await expect(page.getByTestId("service-order")).toHaveCount(0);
 const status=await page.evaluate(async path=>(await fetch(path)).status,`/api/implementation/${id}/attachments/not-mine`);expect([403,404]).toContain(status);
 const manager=await fixture("MANAGER");await login(context,manager.token);await page.goto("/admin/billing/implementation");await expect(page.getByTestId("implementation-workspace")).toHaveCount(0);expect(await db.implementationEngagement.count({where:{facilityId:manager.facility.id}})).toBe(0);
});
test("assisted subscription preference displays no automatic implementation charge",async({page,context})=>{
 const f=await fixture();await login(context,f.token);await page.goto("/admin/billing");await expect(page.getByRole("link",{name:"VSSYL implementation engagements and service orders"})).toBeVisible();await expect(page.getByText("One-time implementation fee applied at checkout.",{exact:true})).toHaveCount(0);await expect(page.getByText("One-time setup",{exact:true})).toHaveCount(0);
});
