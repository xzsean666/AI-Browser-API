import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { API_CONFIG, type ApiConfig, AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("api/v1");
  app.enableShutdownHooks();

  const config = app.get<ApiConfig>(API_CONFIG);
  await app.listen(config.API_PORT, "0.0.0.0");
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error("Failed to start ai-browser-api:", err);
    process.exit(1);
  });
}
