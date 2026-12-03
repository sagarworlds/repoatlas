namespace App.Models;

public partial class User
{
    public void Audit()
    {
        this.Save();
    }
}
