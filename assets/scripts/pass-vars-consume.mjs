// 编排变量传递演示：下游节点引用上游输出变量，并把结果再传给后面的节点。
const args = parseArgs(process.argv.slice(2)).flags;
log(JSON.stringify({ receivedToken: args.token ?? '', receivedUrl: args.url ?? '' }));
