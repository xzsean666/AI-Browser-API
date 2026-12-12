import { Global, Module } from "@nestjs/common";
import { KvdbService } from "./kvdb.service";

@Global()
@Module({
  providers: [KvdbService],
  exports: [KvdbService],
})
export class KvdbModule {}
