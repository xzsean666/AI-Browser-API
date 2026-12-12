import { Body, Controller, Delete, Get, Inject, Param, Post, Put } from "@nestjs/common";
import {
  CreateProfileSchema,
  UpdateProfileSchema,
  type CreateProfileInput,
  type ProfileDto,
  type UpdateProfileInput,
} from "@ai-browser/contracts";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { ProfilesService } from "./profiles.service";

@Controller("profiles")
export class ProfilesController {
  constructor(@Inject(ProfilesService) private readonly profilesService: ProfilesService) {}

  @Post()
  createProfile(
    @Body(new ZodValidationPipe(CreateProfileSchema)) body: CreateProfileInput,
  ): Promise<ProfileDto> {
    return this.profilesService.createProfile(body);
  }

  @Get()
  listProfiles(): Promise<ProfileDto[]> {
    return this.profilesService.listProfiles();
  }

  @Get(":id")
  getProfile(@Param("id") id: string): Promise<ProfileDto> {
    return this.profilesService.getProfile(id);
  }

  @Put(":id")
  updateProfile(
    @Param("id") id: string,
    @Body(new ZodValidationPipe(UpdateProfileSchema)) body: UpdateProfileInput,
  ): Promise<ProfileDto> {
    return this.profilesService.updateProfile(id, body);
  }

  @Delete(":id")
  deleteProfile(@Param("id") id: string): Promise<{ deleted: true; id: string }> {
    return this.profilesService.deleteProfile(id);
  }
}
