interface ZinkProfileResponse {
  success: boolean;
  data?: {
    level: number;
    subscription?: string | null;
  };
}

export async function getUserZinkData(walletAddress: string) {
  const response = await fetch(`https://api.z.ink/v1/public/profile/${walletAddress}`); //TODO: Add env variable
  const data = (await response.json()) as ZinkProfileResponse;

  if (data.success === false) {
    throw new Error("User not found");
  } else {
    const dataToReturn = {
      level: data.data!.level,
      subscription: data.data!.subscription ?? null,
    };
    console.log(dataToReturn);
    return dataToReturn;
  }
}
