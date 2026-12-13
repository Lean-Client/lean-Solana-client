// Both the public gateway and the dedicated worker validate the same requests.
// The handle travels in POST bodies only. Never put it in a URL or a log.
module.exports=function remoteMonitor({schema,fieldsOnly,reject,validate,plan}) {
  const id={type:"string",pattern:"^[a-f0-9]{64}$",description:"Private monitor handle from create_monitor. Keep it private. Anyone with it can read, pause or delete that monitor."};
  const withId={monitor_id:id};
  const consent={type:"boolean",const:true};
  const write=(s,destructiveHint=false)=>({...s,annotations:{...s.annotations,
    readOnlyHint:false,destructiveHint,idempotentHint:s.name!=="create_monitor"}});
  const tools=[
    write(schema("create_monitor","With user consent, run a mainnet monitor even when disconnected. First read sets a baseline. Store the private handle securely. Read changes with read_alerts. Optional single-use unsigned draft on a later unmet-to-met crossing. No signing, trading, callbacks or direct messages.",{
      monitor:plan.inputSchema,confirm_start:consent,
      days:{type:"integer",minimum:1,maximum:7,default:7}
    },["monitor","confirm_start"])),
    schema("get_monitor","Read a private monitor's current status, coverage, expiry and last observations. Check missing sources and age before relying on observations.",withId,["monitor_id"]),
    schema("read_alerts","Read up to 25 private monitor events in sequence. Save next as after. Check history_gap and more. No messages are sent outside MCP. Expired drafts omit their instruction.",{
      ...withId,after:{type:"integer",minimum:0,maximum:Number.MAX_SAFE_INTEGER,default:0}
    },["monitor_id"]),
    write(schema("set_monitor_state","With permission, pause or resume monitoring. Resuming compares against previous observations but cannot prepare a draft on that first read. Expiry does not change.",{
      ...withId,paused:{type:"boolean"},confirm_change:consent
    },["monitor_id","paused","confirm_change"])),
    write(schema("delete_monitor","Only with permission, permanently delete the monitor, stored rules and alert history. Does not revoke instructions already copied.",{
      ...withId,confirm_delete:consent
    },["monitor_id","confirm_delete"]),true)
  ];
  function check(name,args) {
    const spec=tools.find(t=>t.name===name)?.inputSchema;
    if(!spec)reject();
    fieldsOnly(args,spec.properties);
    if(spec.required.some(k=>!Object.hasOwn(args,k)))reject();
    if(name==="create_monitor"){
      if(args.confirm_start!==true||args.days!==undefined&&
         (!Number.isInteger(args.days)||args.days<1||args.days>7))reject();
      validate(args.monitor);
      return;
    }
    if(typeof args.monitor_id!=="string"||!new RegExp(id.pattern).test(args.monitor_id)||
       args.after!==undefined&&(!Number.isSafeInteger(args.after)||args.after<0)||
       name==="set_monitor_state"&&(typeof args.paused!=="boolean"||args.confirm_change!==true)||
       name==="delete_monitor"&&args.confirm_delete!==true)reject();
  }
  return {tools,check};
};
